// Radio 1.48: editor e navegação; persistência exclusivamente pela API SyncNotas.
const ntCtx=()=>({ed:null,el:null,timer:null,shown:null,sujo:false,posImg:null,alvo:null,barra:null,buscaEl:null,grupoArrasto:null});
const NT={...ntCtx(),sync:null};
let NP=null;
// 1.79: vai-e-vem entre páginas inteiras. pilha/fut = lugares já visitados {pagina,scroll,foco}; seq = posição no history do navegador (pushState {ntSeq}).
const NTN={pilha:[],fut:[],seq:0,ign:[]};   // ign: popstates que nós mesmos provocamos (history.go depois de já ter restaurado)
try{NTN.seq=Number(history.state?.ntSeq)||0}catch(e){}
// últimas páginas abertas, já com o doc em memória: voltar a elas não lê disco nem rede (valem enquanto o índice diz que são a mesma versão)
const ntMem=new Map();
function ntMemGuarda(id,p){if(!id||!p?.doc)return;ntMem.delete(id);ntMem.set(id,p);while(ntMem.size>5)ntMem.delete(ntMem.keys().next().value)}
function ntMemPega(id){const p=ntMem.get(id);if(!p)return null;const m=pgAcharMeta(id);return m&&String(m.atualizado||'')===String(p.atualizado||'')?p:null}
const NT_ABERTOS='bcbr_nt_abertos',NT_COR='bcbr_nt_cor',NT_LAT='bcbr_nt_lat',NT_COR_PAD='bcbr_nt_cor_padrao',NT_LATW='bcbr_nt_latw',NT_PT_FECHADAS='bcbr_nt_pastas_fechadas',NT_TOC_LS='bcbr_nt_toc_off';

// Ícones SVG Lucide de traço fino compartilhados entre notas.js e notas2.js
const NT_SVG=(()=>{const s=d=>`<svg class="nt-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;return {
  undo:s('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>'),
  redo:s('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"/>'),
  link:s('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  outdent:s('<path d="M21 12H11"/><path d="M21 18H11"/><path d="M21 6H11"/><path d="m7 8-4 4 4 4"/>'),
  indent:s('<path d="M21 12H11"/><path d="M21 18H11"/><path d="M21 6H11"/><path d="m3 8 4 4-4 4"/>'),
  toggles:s('<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>'),
  selMulti:s('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/>'),
  copy:s('<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'),
  scissors:s('<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88"/><path d="M14.47 14.48 20 20"/><path d="M8.12 8.12 12 12"/>'),
  up:s('<path d="m18 15-6-6-6 6"/>'),
  down:s('<path d="m6 9 6 6 6-6"/>'),
  aninhar:s('<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>'),
  sair:s('<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>'),
  ext:s('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
  trash:s('<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>'),
  clip:s('<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>'),
  hist:s('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>'),
  kbd:s('<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>'),
  x:s('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  pin:s('<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>'),
  folder:s('<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'),
  file:s('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>'),
  cards:s('<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/>'),
  img:s('<rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.8" cy="9.6" r="1.6"/><path d="M20.5 15.6l-4.6-4.6-8.6 8.4"/>'),
}})();
const NT_SETA_SVG='<svg class="nt-seta-ic" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M3.5 2L9.5 6L3.5 10Z" fill="currentColor"/></svg>';

// 2.17.0: pilha inferior unica — barra de selecao, aviso de fotos copiadas e Desfazer ficam no mesmo contentor (nunca se sobrepoem)
function ntPilha(){
  if(typeof document==='undefined'||!document.body)return null;
  let p=document.getElementById('nt_pilha');
  if(p)return p;
  p=document.createElement('div');p.id='nt_pilha';p.className='nt-pilha';
  const aj=()=>{
    if(typeof document==='undefined'||!document.body)return;
    const n=p.children.length;
    document.body.classList.toggle('nt-pilha-on',n>0);
    document.documentElement.style.setProperty('--nt-pilha-h',n?(p.offsetHeight||0)+'px':'0px');
  };
  p._aj=aj;
  if(typeof MutationObserver==='function')new MutationObserver(aj).observe(p,{childList:true});
  if(typeof ResizeObserver==='function')new ResizeObserver(aj).observe(p);
  document.body.appendChild(p);
  return p;
}
function ntPilhaPoe(el){const p=ntPilha();(p||document.body).appendChild(el);p?._aj?.();return el}
// Toast com botão "Desfazer" (usa kitui.toast se existir; senão fallback próprio de 4 s)
function ntToastDesfazer(msg,fn){
  if(window.kitui?.toast){window.kitui.toast(msg,'Desfazer',fn);return}
  document.getElementById('nt_toast_undo')?.remove();
  const el=document.createElement('div');el.id='nt_toast_undo';el.className='nt-toast-undo';el.setAttribute('role','status');
  el.innerHTML=`<span>${esc(msg)}</span><button type="button" class="nt-toast-undo-bt">Desfazer</button>`;
  el.style.cssText='display:flex;align-items:center;gap:12px;padding:10px 14px;border-radius:10px;background:#1f2937;color:#fff;font-size:14px;box-shadow:0 8px 24px rgba(0,0,0,.28)';
  const bt=el.querySelector('button');bt.style.cssText='border:0;background:transparent;color:#93c5fd;font-weight:600;cursor:pointer;padding:6px 4px;min-height:32px';
  const tm=setTimeout(()=>el.remove(),4000);
  bt.onclick=()=>{clearTimeout(tm);el.remove();try{fn?.()}catch(e){}};
  ntPilhaPoe(el);
}
// View Transitions API (só para trocas internas nas Notas)
function ntTransicaoPagina(fn){
  if(window.kitui?.go){window.kitui.go(fn);return}
  if(typeof document!=='undefined'&&document.startViewTransition&&!matchMedia?.('(prefers-reduced-motion:reduce)').matches){
    try{document.startViewTransition(fn);return}catch(e){}
  }
  fn();
}
// True em economia de dados / celular / rede lenta (pula pré-carga pesada)
function ntRedeEconomica(){
  const cn=typeof navigator!=='undefined'?navigator.connection:null;
  return !!(cn&&(cn.saveData||cn.type==='cellular'||/^(slow-2g|2g|3g)$/.test(cn.effectiveType||'')));
}
// True quando TODAS as transações que alteraram o doc são só edição inline num mesmo textblock
function ntSoTextoEmBloco(trs){
  let viu=false;
  for(const tr of trs||[]){
    if(!tr.docChanged)continue;
    viu=true;
    if(!tr.steps?.length)return false;
    for(let i=0;i<tr.steps.length;i++){
      const s=tr.steps[i],d0=tr.docs?.[i];
      if(!s?.slice||s.from==null||s.to==null||!d0)return false;
      if(s.slice.openStart!==0||s.slice.openEnd!==0||s.slice.content.childCount>1)return false;
      let bloco=false;s.slice.content.forEach(n=>{if(n.isBlock)bloco=true});
      if(bloco)return false;
      try{
        const $a=d0.resolve(s.from),$b=d0.resolve(s.to);
        if(!$a.sameParent($b)||!$a.parent.isTextblock)return false;
      }catch(e){return false}
    }
  }
  return viu;
}
// Encontra o contexto do editor (NT, NP ou mini do Atlas) a partir da instância `ed`
function ntCtxDeEd(ed){
  if(!ed)return null;
  if(NT?.ed===ed)return NT;
  if(NP?.ed===ed)return NP;
  if(NT?._atlasEds)for(const m of NT._atlasEds.values())if(m?.ed===ed)return m;
  return null;
}

// ===== Funções puras: documento <-> blocos, migração das notas antigas =====
const ntNovoId=()=>'b'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
// Tira atributos nulos para comparar conteúdo sem falsos "alterados" (o editor preenche atributos padrão).
function ntCanon(n){
  if(Array.isArray(n))return n.map(ntCanon);
  if(!n||typeof n!=='object')return n;
  const o={};for(const k of Object.keys(n).sort()){
    const v=n[k];if(v===null||v===undefined)continue;
    if(k==='attrs'){const a=ntCanon(v);if(Object.keys(a).length)o.attrs=a;continue}
    if(k==='marks'&&!v.length)continue;
    o[k]=ntCanon(v);
  }return o;
}
const ntIgual=(a,b)=>JSON.stringify(ntCanon(a))===JSON.stringify(ntCanon(b));
// doc do editor -> blocos. `anteriores` = blocos já salvos: bloco igual ao anterior mantém `atualizado` (e a forma salva).
function ntBlocos(doc,anteriores,agora=new Date().toISOString()){
  const ant=new Map((anteriores||[]).map(b=>[b.id,b])),vistos=new Set();
  return (doc?.content||[]).map(n=>{
    let id=n.attrs?.id;if(!id||vistos.has(id)){id=ntNovoId();n={...n,attrs:{...n.attrs,id}}}
    vistos.add(id);const a=ant.get(id);
    return a&&ntIgual(a.conteudo,n)?a:{id,atualizado:agora,conteudo:n};
  });
}
// blocos -> doc do editor (sempre com pelo menos um parágrafo).
function ntDocumento(blocos){return {type:'doc',content:(blocos||[]).length?blocos.map(b=>b.conteudo):[{type:'paragraph'}]}}

const ntLsLista=k=>{try{const b=JSON.parse(localStorage.getItem(k)||'null');return Array.isArray(b)?b:null}catch(e){return null}};
const ntPaginas=()=>{const est=SyncNotas.estado(),ab=est.abertas||{};return est.paginas.map(p=>({...ab[p.id],...p,...(NT.pagina===p.id&&NT.paginaDados?NT.paginaDados:{}),...(NP?.pagina===p.id&&NP.paginaDados?NP.paginaDados:{})}))};
const ntPaginasMeta=()=>(SyncNotas.paginasMeta?SyncNotas.paginasMeta():ntPaginas()).map(p=>NT.pagina===p.id&&NT.paginaDados?{...p,titulo:NT.paginaDados.titulo,pasta:NT.paginaDados.pasta,ordem:NT.paginaDados.ordem,fixada:NT.paginaDados.fixada,larga:NT.paginaDados.larga}:p);
const ntPastas=()=>Array.isArray(SM.d?.notasPaginas?.pastas)?SM.d.notasPaginas.pastas:[];
const ntPastaDa=p=>ntPastas().some(f=>f.id===p.pasta)?p.pasta:'';
const pgAchar=id=>ntPaginas().find(p=>p.id===id);
const pgAcharMeta=id=>ntPaginasMeta().find(p=>p.id===id);
const ntPgOrdem=(a,b)=>(Number(a.ordem)||0)-(Number(b.ordem)||0)||String(a.id).localeCompare(String(b.id));
const ntPaginaLarga=()=>!!(NT.pagina&&!NT.prel&&!NT.laudos&&!NT.atlas&&(NT.paginaDados?.larga??pgAcharMeta(NT.pagina)?.larga));
const ntPaginaAtlas=()=>{if(!NT.pagina||NT.prel||NT.laudos||NT.atlas)return false;const pid=NT.paginaDados?.pasta??pgAcharMeta(NT.pagina)?.pasta;if(!pid)return false;return (ntPastas().find(f=>f.id===pid)?.titulo||'').trim().toLowerCase()==='atlas'};
const ntPaginaAtlasOuAulas=(c=NT)=>{if(c===NT&&NT.atlas)return true;const id=c?.pagina;if(!id)return !!(NT.atlas);const pid=c.paginaDados?.pasta??pgAcharMeta(id)?.pasta;if(!pid)return false;const nome=(ntPastas().find(f=>f.id===pid)?.titulo||'').trim().toLowerCase();return nome==='atlas'||nome==='aulas'};
const ntAplicaLargura=()=>{const el=document.querySelector('.nt');if(!el)return;el.classList.toggle('larga',ntPaginaLarga());el.classList.toggle('atlas',ntPaginaAtlas())};

// Texto antigo (1.37/1.38) -> blocos do editor: "- "/"• " listas, "> " toggles (recuo = dentro), "[img:arquivo]" imagem, resto parágrafos.
const ntRecuo=l=>/^[ \t]*/.exec(l)[0].replace(/\t/g,'  ').length;
const ntTxt=s=>s?[{type:'text',text:s}]:undefined;
const ntPar=s=>({type:'paragraph',...(s?{content:ntTxt(s)}:{})});
function ntParse(lin){
  const out=[];let i=0;
  while(i<lin.length){
    const l=lin[i];if(!l.trim()){i++;continue}
    const base=ntRecuo(l);let m;
    const filhos=()=>{let j=i+1;while(j<lin.length&&(!lin[j].trim()||ntRecuo(lin[j])>base))j++;while(j>i+1&&!lin[j-1].trim())j--;const f=lin.slice(i+1,j);i=j;return f};
    if((m=/^\s*>(?: (.*))?$/.exec(l))){
      const f=ntParse(filhos());
      out.push({type:'details',content:[{type:'detailsSummary',...(m[1]?.trim()?{content:ntTxt(m[1].trim())}:{})},{type:'detailsContent',content:f.length?f:[ntPar('')]}]});continue;
    }
    if((m=/^\s*[-•](?:\s+(.*))?$/.exec(l))){
      const item={type:'listItem',content:[ntPar((m[1]||'').trim()),...ntParse(filhos())]},u=out[out.length-1];
      if(u?.type==='bulletList')u.content.push(item);else out.push({type:'bulletList',content:[item]});continue;
    }
    if((m=/^\s*\[img:([\w.-]+)\]\s*$/.exec(l))){out.push({type:'image',attrs:{src:'./img/'+m[1]}});i++;continue}
    out.push(ntPar(l.trim()));const f=filhos();if(f.length)out.push(...ntParse(f));
  }return out;
}
const ntTextoParaBlocos=texto=>ntParse(String(texto||'').split(/\r?\n/));
const ntChave=n=>Number.isFinite(n.ordem)?n.ordem:-(Date.parse(n.em||n.atualizado||'')||0);
const ntOrdenadas=notas=>[...(notas||[])].sort((a,b)=>Number(!!b.fixa)-Number(!!a.fixa)||ntChave(a)-ntChave(b)||String(a.id).localeCompare(String(b.id)));
// Cada nota antiga vira um toggle de topo com o título; ids derivados do id da nota (migração igual em qualquer aparelho).
function ntNotaParaBloco(n){
  const id='b'+n.id,cont=ntTextoParaBlocos(n.texto);
  return {id,atualizado:n.atualizado||n.em||new Date().toISOString(),conteudo:{type:'details',attrs:{id},content:[
    {type:'detailsSummary',...(String(n.titulo||'').trim()?{content:ntTxt(String(n.titulo).trim())}:{})},
    {type:'detailsContent',content:cont.length?cont:[ntPar('')]}]}};
}
function ntAntes(){if(NT.ed&&NT.sujo)ntSalvaDoc();ntTituloSalva();if(NP)ntPeekAntes(NP);if(NT._atlasEds)for(const c of NT._atlasEds.values())if(c?.ed&&c.sujo)c._salvaBloco?.()}
function ntTemPendentes(){return (SyncNotas.resumo?SyncNotas.resumo():SyncNotas.estado()).pendentes>0}
function ntSync(){return SyncNotas.enviar()}
function ntSalvaDoc(c=NT){   // c: contexto do editor (NT = página principal; NP = painel flutuante; mini = Atlas inline)
  if(c._salvaBloco){c._salvaBloco();return}
  clearTimeout(c.timer);c.timer=0;
  if(c.idleId&&typeof cancelIdleCallback==='function'){cancelIdleCallback(c.idleId);c.idleId=0}
  if(!c.ed||!c.paginaDados)return;
  if(c._progFlush)c._progFlush();
  const ant=c.shown||[],blocos=ntBlocos(ntLazyJson(c),ant);c.sujo=false;
  if(ntIgual(blocos,ant))return;
  ntLembSincroniza(ant,blocos);
  c.paginaDados={...c.paginaDados,doc:{v:1,blocos},atualizado:ntAgora()};
  c.shown=blocos;SyncNotas.salvarPagina(c.paginaDados);
  if(c.pagina)NT._atlasPgCache?.set(c.pagina,c.paginaDados);
  if(NT.atlas&&NT._atlasMod?.atualizarAtlasVivo)NT._atlasMod.atualizarAtlasVivo();
}
function ntTituloAuto(el){
  if(!el)return;
  const aj=()=>{el.style.height='auto';el.style.height=el.scrollHeight+'px'};
  aj();
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>{if(el.isConnected)aj()});   // 1.86.0: remede depois do layout (evita altura de ~90 px no celular)
}
if(typeof window!=='undefined')window.addEventListener('resize',()=>ntTituloAuto(document.getElementById('nt_titulo')));
function ntTituloSalva(){
  const el=document.getElementById('nt_titulo'),p=NT.paginaDados;if(!el||!p||p.titulo===el.value)return;
  p.titulo=el.value;p.atualizado=ntAgora();SyncNotas.salvarPagina(p);document.title=p.titulo||'Sem título';ntLateralPinta();
}

// ===== Estado aberto/fechado dos toggles: por aparelho (localStorage), fora do documento =====
let ntAbertosCache=null;
function ntAbertosLer(){if(ntAbertosCache)return ntAbertosCache;try{return ntAbertosCache=new Set(JSON.parse(localStorage.getItem(NT_ABERTOS)||'[]'))}catch(e){return ntAbertosCache=new Set()}}
function ntAbertosGrava(s){ntAbertosCache=s;try{localStorage.setItem(NT_ABERTOS,JSON.stringify([...s]))}catch(e){}}
if(typeof window!=='undefined')window.addEventListener('storage',e=>{if(e.key===NT_ABERTOS)ntAbertosCache=null});
function ntEhToggleImg(node){
  if(!node||node.type.name!=='details'||node.childCount!==2)return false;
  const cont=node.lastChild;if(!cont||!cont.childCount)return false;
  let temImg=false;
  for(let i=0;i<cont.childCount;i++){
    const f=cont.child(i);
    if(f.type.name==='details')return false;
    if(f.type.name==='image')temImg=true;
  }
  return temImg;
}
function ntEhToggleImgJson(n){
  if(!n||n.type!=='details'||!Array.isArray(n.content)||n.content.length!==2)return false;
  const c=n.content[1]?.content||[];if(!c.length)return false;
  let temImg=false;
  for(const f of c){if(f.type==='details')return false;if(f.type==='image')temImg=true}
  return temImg;
}
// 2.13.5: nas páginas Notas RM, Notas TC e Notas USG o toggle com imagens começa fechado (Artur, 17/12/2026)
const ntFechaImgPg=c=>/^notas\s+(rm|tc|usg?|ultra)/i.test(String(c?.paginaDados?.titulo||'').trim());
function ntAberto(id,padraoAberto=false){
  if(!id)return !!padraoAberto;
  const s=ntAbertosLer();
  if(s.has('!'+id))return false;
  if(s.has(id))return true;
  return !!padraoAberto;
}
function ntAbertoSalva(id,aberto,padraoAberto=false){
  if(!id)return;
  const s=ntAbertosLer();
  if(aberto){s.add(id);s.delete('!'+id)}
  else{s.delete(id);if(padraoAberto)s.add('!'+id);else s.delete('!'+id)}
  ntAbertosGrava(s);
}
function ntPoeAberto(dom,aberto,semLazy){if(aberto&&!semLazy)ntLazyDom(dom);dom.classList.toggle('is-open',aberto);dom.querySelector(':scope>button')?.setAttribute('aria-expanded',String(aberto))}
// 1.53: abrir/fechar à mão mantém o toggle onde está na tela. Ao fechar, o editor guarda a altura que tinha (min-height até a próxima edição) para a página
// não encolher e subir sozinha no fim da rolagem; o resto (altura mudando acima) é compensado pela diferença de `top`.
function ntAbreFixo(dom,aberto){
  const el=dom.closest('.ProseMirror')?.parentElement,antes=dom.getBoundingClientRect().top;
  if(el&&!aberto&&!el.closest('.atl-ed-host'))el.style.minHeight=el.offsetHeight+'px';
  ntPoeAberto(dom,aberto);
  const d=dom.getBoundingClientRect().top-antes;if(d)window.scrollBy(0,d);
}
function ntSoltaAltura(c){if(c.el?.style.minHeight)c.el.style.minHeight=''}
// Ctrl+Alt+T abre/fecha todos os toggles da página do editor `c`; Ctrl+Enter, o toggle do cursor. Só estado de tela (classe + localStorage): fora do documento, do histórico e do sync.
function ntTodosNo(c){
  let ds=[...c.el.querySelectorAll('[data-type="details"]')];
  const abrir=!(ds.length&&ds.every(d=>d.classList.contains('is-open')));
  if(abrir&&c.lazy?.size){ntLazyTudo(c);ds=[...c.el.querySelectorAll('[data-type="details"]')]}   // 1.79: abrir tudo = montar tudo
  ds.forEach(d=>ntPoeAberto(d,abrir));
  const s=ntAbertosLer();ds.forEach(d=>{if(!d.dataset.id)return;const pImg=d.dataset.imgTgl==='1';if(abrir){s.add(d.dataset.id);s.delete('!'+d.dataset.id)}else{s.delete(d.dataset.id);if(pImg)s.add('!'+d.dataset.id);else s.delete('!'+d.dataset.id)}});ntAbertosGrava(s);   // (só os desta página: os das outras guardam o seu)
  return true;
}
function ntToggleCursor(c){
  const sel=c.ed.state.selection,$=sel.$from,n=sel.node;
  const abre=(pos,no)=>{const dom=c.ed.view.nodeDOM(pos);if(dom instanceof Element){const a=!dom.classList.contains('is-open');ntAbreFixo(dom,a);ntAbertoSalva(no.attrs.id,a,dom.dataset.imgTgl==='1')}return true};
  if(n?.type.name==='details')return abre(sel.from,n);
  for(let d=$.depth;d>=1;d--)if($.node(d).type.name==='details')return abre($.before(d),$.node(d));
  return false;
}

// ===== 1.79: página gigante abre rápido — toggles FECHADOS sob demanda =====
// Só em página grande (> NT_LAZY_NOS nós): no editor, o conteúdo de cada toggle fechado vira um parágrafo vazio ("toque") e o conteúdo real fica em
// c.lazy (id do toggle -> JSON). Ao abrir (clique, Ctrl+Enter, link para bloco, busca, copiar/arrastar) ele é montado por transação fora do histórico.
// O JSON salvo/sincronizado é sempre o completo (ntLazyJson recoloca o conteúdo guardado); `c.shown` e o formato salvo não mudam.
let NT_LAZY_NOS=4000;
function ntContaNos(n){let k=1;if(n&&n.content)for(const f of n.content)k+=ntContaNos(f);return k}
function ntLazyDecide(c,blocos){
  c.lazy=new Map();c._lazyVistos=new Set();c.lazyOn=false;
  let t=0;for(const b of blocos||[]){t+=ntContaNos(b.conteudo);if(t>NT_LAZY_NOS){c.lazyOn=true;break}}
}
function ntLazyPoda(c,n,vistos){
  if(!n||!n.content)return n;
  if(n.type==='details'&&n.content.length===2){
    const id=n.attrs?.id,[sum,cont]=n.content;
    if(id&&!vistos.has(id)&&cont?.type==='detailsContent'&&cont.content?.length&&!(cont.content.length===1&&!cont.content[0].content)&&!ntAberto(id,ntEhToggleImgJson(n)&&!ntFechaImgPg(c))){
      vistos.add(id);c.lazy.set(id,cont.content);
      return {...n,content:[sum,{...cont,content:[{type:'paragraph'}]}]};
    }
    if(id)vistos.add(id);
  }
  let mud=false;const f=n.content.map(x=>{const y=ntLazyPoda(c,x,vistos);if(y!==x)mud=true;return y});
  return mud?{...n,content:f}:n;
}
function ntLazyBlocos(c,blocos){
  if(!c.lazyOn)return blocos;
  return blocos.map(b=>{const k=ntLazyPoda(c,b.conteudo,c._lazyVistos);return k===b.conteudo?b:{...b,conteudo:k}});
}
const ntLazyEhToque=dc=>!!dc&&dc.type.name==='detailsContent'&&dc.childCount===1&&dc.firstChild.type.name==='paragraph'&&!dc.firstChild.content.size;
// Monta o conteúdo guardado dos toggles-toque em [de,ate] (ou só o `id`). raso: os toggles fechados de dentro viram toque de novo; senão (copiar/arrastar/buscar) vem tudo.
function ntLazyTr(c,state,tr,{de=0,ate=1e9,id=null,raso=false}={}){
  const alvos=[];
  state.doc.nodesBetween(Math.max(0,de),Math.min(ate,state.doc.content.size),(n,pos)=>{
    if(n.type.name==='details'){const i=n.attrs.id;if((!id||i===id)&&c.lazy.has(i)&&ntLazyEhToque(n.lastChild))alvos.push([pos,n,i])}
    return !n.isTextblock&&!(id&&alvos.length);
  });
  if(!alvos.length)return false;
  const sch=state.schema;
  for(const [pos,n,i] of alvos.reverse()){
    let js=c.lazy.get(i);ntPreToggle(c,i);c.lazy.delete(i);
    if(raso){const v=new Set([...c.lazy.keys(),i]);js=js.map(x=>ntLazyPoda(c,x,v))}
    const ini=pos+1+n.firstChild.nodeSize+1;
    tr.replaceWith(ini,ini+n.lastChild.content.size,js.map(j=>sch.nodeFromJSON(j)));
  }
  return true;
}
function ntLazyExp(c,op){
  if(!c.ed||!c.lazy?.size)return false;
  const st=c.ed.state,tr=st.tr;if(!ntLazyTr(c,st,tr,op))return false;
  c.ed.view.dispatch(tr.setMeta('addToHistory',false).setMeta('ntRemoto',true).setMeta('ntLazy',true));return true;
}
// Garante que um toggle lazy seja completamente montado (raso:false) antes de desembrulhar/converter/apagar
function ntGaranteToggleMontado(c,ed,det){
  const ctx=c||ntCtxDeEd(ed),id=det?.attrs?.id;
  if(!ctx||!id||!ctx.lazy?.has(id))return false;
  return !!ntLazyExp(ctx,{id,raso:false});
}
function ntLazyTudo(c){ntLazyExp(c,{});c.lazy?.clear()}
// seleção (texto ou blocos marcados) montada por inteiro antes de copiar/cortar/arrastar
function ntLazySel(c){
  if(!c?.ed||!c.lazy?.size)return;
  const st=c.ed.state;let de=1e9,ate=0;
  for(const r of st.selection.ranges){de=Math.min(de,r.$from.pos);ate=Math.max(ate,r.$to.pos)}
  try{for(const p of ntBselPos(st)){const n=st.doc.nodeAt(p);if(n){de=Math.min(de,p);ate=Math.max(ate,p+n.nodeSize)}}}catch(e){}
  if(ate>de)ntLazyExp(c,{de,ate});
}
function ntLazyDom(dom){
  const c=[NT,NP].find(x=>x?.lazy?.size&&x.el?.contains(dom));
  if(c&&dom.dataset.id)ntLazyExp(c,{id:dom.dataset.id,raso:true});
}
// JSON completo do documento do editor (toques trocados pelo conteúdo guardado)
function ntLazyJson(c){
  if(!c.lazy?.size)return c.ed.getJSON();
  const js=n=>{
    if(n.isText)return n.toJSON();
    const o={type:n.type.name};for(const _ in n.attrs){o.attrs=n.attrs;break}
    const toque=n.type.name==='details'&&c.lazy.has(n.attrs.id)&&ntLazyEhToque(n.lastChild);
    if(n.content.size){const k=[];n.forEach((f,_,i)=>k.push(toque&&i===n.childCount-1?{type:'detailsContent',content:c.lazy.get(n.attrs.id)}:js(f)));o.content=k}
    if(n.marks.length)o.marks=n.marks.map(m=>m.toJSON());
    return o;
  };
  return js(c.ed.state.doc);
}
// id de toggle guardado cujo conteúdo tem o bloco `bloco` (para o link ?bloco= abrir os ancestrais fechados)
function ntLazyPaiDe(c,bloco){
  const tem=n=>n&&(n.attrs?.id===bloco||(n.content&&n.content.some(tem)));
  for(const [id,cont] of c.lazy||[])if(cont.some(tem))return id;
  return null;
}
// um toque nunca é editado: cursor entrando nele monta o conteúdo; guarda em limbo ids lazy que sumiram por transação não-remota para sobreviver a Undo
function ntLazyExt(c){
  const {Plugin,PluginKey}=TT.pm.state;
  return TT.Extension.create({name:'lazyToggle',addProseMirrorPlugins(){return [new Plugin({key:new PluginKey('lazyToggle'),appendTransaction(trs,_a,state){
    const docMudou=trs.some(t=>t.docChanged);
    if(docMudou&&trs.some(t=>t.docChanged&&!t.getMeta('ntRemoto'))&&(c.lazy?.size||c._lazyLimbo?.size)){
      if(!c._lazyLimbo)c._lazyLimbo=new Map();
      const noDoc=new Set(),noDocToque=new Set();
      state.doc.descendants(n=>{if(n.type.name==='details'&&n.attrs?.id){noDoc.add(n.attrs.id);if(ntLazyEhToque(n.lastChild))noDocToque.add(n.attrs.id)}return !n.isTextblock});
      for(const [id,val] of [...(c.lazy?.entries()||[])]){
        if(!noDoc.has(id)){c._lazyLimbo.set(id,val);c.lazy.delete(id);while(c._lazyLimbo.size>50)c._lazyLimbo.delete(c._lazyLimbo.keys().next().value)}
      }
      for(const [id,val] of [...c._lazyLimbo.entries()]){
        if(noDocToque.has(id)&&!c.lazy.has(id)){c.lazy.set(id,val);c._lazyLimbo.delete(id)}
        else if(noDoc.has(id)){c._lazyLimbo.delete(id)}
      }
    }
    if(!c.lazy?.size||!trs.some(t=>t.selectionSet||t.docChanged))return null;
    const $=state.selection.$from;
    for(let d=$.depth;d>=1;d--){
      if($.node(d).type.name==='detailsContent'&&ntLazyEhToque($.node(d))&&d>=2){
        const pai=$.node(d-1);
        if(pai.type.name==='details'&&c.lazy.has(pai.attrs.id)){const tr=state.tr;if(ntLazyTr(c,state,tr,{id:pai.attrs.id,raso:true,de:$.before(d-1),ate:$.after(d-1)}))return tr.setMeta('addToHistory',false).setMeta('ntRemoto',true)}
      }
    }
    return null}})]}});
}

// ===== Paleta de cores (Notion); o documento guarda var(--ntc-…)/var(--ntb-…), definidas no CSS por tema =====
const NT_CORES=[['cinza','Cinza'],['marrom','Marrom'],['laranja','Laranja'],['amarelo','Amarelo'],['verde','Verde'],['azul','Azul'],['roxo','Roxo'],['rosa','Rosa'],['vermelho','Vermelho']];
// Cor padrão do Ctrl+Shift+H (por aparelho): qualquer cor de texto ou de fundo marcada com ★ na paleta. Sem padrão, fundo amarelo.
function ntCorPadrao(){try{const c=JSON.parse(localStorage.getItem(NT_COR_PAD)||'null');if(c&&['texto','fundo'].includes(c.tipo)&&NT_CORES.some(x=>x[0]===c.cor))return c}catch(e){}return null}
function ntCorPadraoSet(tipo,cor){   // marcar de novo a mesma cor desmarca
  const a=ntCorPadrao();try{a&&a.tipo===tipo&&a.cor===cor?localStorage.removeItem(NT_COR_PAD):localStorage.setItem(NT_COR_PAD,JSON.stringify({tipo,cor}))}catch(e){}
  return ntCorPadrao();
}
function ntAplicaCor(ed,tipo,cor){
  const css=`var(--nt${tipo==='texto'?'c':'b'}-${cor})`,atual=ed.getAttributes('textStyle')[tipo==='texto'?'color':'backgroundColor'];
  try{localStorage.setItem(NT_COR,JSON.stringify({tipo,cor}))}catch(e){}
  const ch=ed.chain().focus();
  if(atual===css)return (tipo==='texto'?ch.unsetColor():ch.unsetBackgroundColor()).run();
  return (tipo==='texto'?ch.setColor(css):ch.setBackgroundColor(css)).run();
}
function ntSemCor(ed){return ed.chain().focus().unsetColor().unsetBackgroundColor().run()}

// ===== Movimento de blocos (Tab/Shift+Tab, menu da alça) =====
// Bloco "movível" no ponto: item de lista, ou filho direto de documento/toggle/destaque/citação (parágrafo, título, toggle, imagem…).
const NT_PAIS=new Set(['doc','detailsContent','callout','blockquote']);
const ntEhItem=n=>n.type.name==='listItem'||n.type.name==='taskItem';
function ntBlocoEm(doc,pos){
  const $p=doc.resolve(Math.max(0,Math.min(pos,doc.content.size)));
  for(let d=$p.depth;d>=1;d--){
    const n=$p.node(d),pai=$p.node(d-1);
    if(n.type.name==='listItem'||n.type.name==='taskItem'||(NT_PAIS.has(pai.type.name)&&!['bulletList','orderedList','taskList'].includes(n.type.name))||(ntEhItem(pai)&&$p.index(d-1)>0))   // (1.53) filho de item de lista, depois do 1º parágrafo, também é um bloco
      return {pos:$p.before(d),node:n,pai,idx:$p.index(d-1),depth:d};
  }return null;
}
// Bloco logo "à frente" de p (imagem, divisória) ou o que contém p.
function ntBlocoPos(doc,p){
  const n=doc.nodeAt(p);
  if(n&&n.isBlock&&n.isLeaf){const $=doc.resolve(p);return {pos:p,node:n,pai:$.parent,idx:$.index(),depth:$.depth+1}}
  return ntBlocoEm(doc,p+1);
}
// Move o bloco para `destino` (posição no doc ANTES da mudança), mantendo a seleção dentro dele.
function ntMovePara(ed,b,destino,selDeslocada=true){
  const {state,view}=ed,tr=state.tr,tam=b.node.nodeSize,off=state.selection.from-b.pos;
  const dentro=state.selection.from>=b.pos&&state.selection.from<=b.pos+tam;
  let novo;
  if(destino<=b.pos){tr.delete(b.pos,b.pos+tam);tr.insert(destino,b.node);novo=destino}
  else{tr.insert(destino,b.node);tr.delete(b.pos,b.pos+tam);novo=destino-tam}
  const S=TT.pm.state;
  try{tr.setSelection(state.selection.node&&dentro?S.NodeSelection.create(tr.doc,novo):dentro&&selDeslocada?S.TextSelection.create(tr.doc,novo+Math.min(off,tam-1)):S.Selection.near(tr.doc.resolve(novo+1)))}catch(e){}   // (1.53: imagem/divisória selecionada continua selecionada)
  view.dispatch(tr.scrollIntoView());return novo;
}
function ntSobeDesce(ed,b,dir){
  const {pai,idx}=b;if(dir<0&&idx===0||dir>0&&idx>=pai.childCount-1)return false;
  if(ntEhItem(pai)&&(dir<0?idx-1:idx)===0)return false;   // o 1º filho de um item de lista tem de ser parágrafo
  if(dir<0){ntMovePara(ed,b,b.pos-pai.child(idx-1).nodeSize);return true}
  ntMovePara(ed,b,b.pos+b.node.nodeSize+pai.child(idx+1).nodeSize);return true;
}
// Tab: entra no toggle anterior (vira o último filho dele). Shift+Tab: sai do toggle atual (vira irmão logo depois dele).
// Item de lista (1.41): Tab aninha na lista; se não dá (1º item) e a lista vem logo depois de um toggle, o item (com os filhos) vira o último
// filho do toggle, ainda como item de lista. Shift+Tab: item de nível mais alto dentro de um toggle sai para depois dele; senão desaninha.
const NT_LISTAS=['bulletList','orderedList','taskList'],NT_ITENS=['listItem','taskItem'];
function ntItemParaToggle(ed,b){
  const {state,view}=ed,doc=state.doc,$=doc.resolve(b.pos),lista=$.parent,listaPos=$.before(),avo=$.node($.depth-1),iL=$.index($.depth-1);
  if(b.idx!==0||!iL)return false;
  const ant=avo.child(iL-1);if(ant.type.name!=='details')return false;
  const ini=listaPos-ant.nodeSize,fimConteudo=ini+ant.nodeSize-2,conteudo=ant.lastChild,ult=conteudo.lastChild,S=TT.pm.state,off=state.selection.from-b.pos;
  const tr=state.tr,tam=b.node.nodeSize;let itemPos;
  if(lista.childCount===1)tr.delete(listaPos,listaPos+lista.nodeSize);else tr.delete(b.pos,b.pos+tam);   // (depois do toggle: não mexe nas posições dele)
  if(ult.type===lista.type){tr.insert(fimConteudo-1,b.node);itemPos=fimConteudo-1}   // já termina numa lista do mesmo tipo: entra nela
  else if(conteudo.childCount===1&&ult.type.name==='paragraph'&&!ult.content.size){tr.replaceWith(fimConteudo-ult.nodeSize,fimConteudo,lista.type.create(null,b.node));itemPos=fimConteudo-ult.nodeSize+1}   // o parágrafo vazio do toggle novo é substituído
  else{tr.insert(fimConteudo,lista.type.create(null,b.node));itemPos=fimConteudo+1}
  try{tr.setSelection(S.TextSelection.create(tr.doc,itemPos+Math.min(off,tam-1)))}catch(e){}
  ntAbertoSalva(ant.attrs.id,true);const domAntes=view.nodeDOM(ini);if(domAntes instanceof Element)ntPoeAberto(domAntes,true);
  view.dispatch(tr.scrollIntoView());const dom=view.nodeDOM(ini);if(dom instanceof Element)ntPoeAberto(dom,true);
  return true;
}
function ntItemSaiToggle(ed,b){
  const {state,view}=ed,doc=state.doc,$=doc.resolve(b.pos),lista=$.parent,listaPos=$.before(),avo=$.node($.depth-1);
  if(avo.type.name!=='detailsContent')return false;   // aninhado em outro item, ou fora de toggle: segue o desaninhar normal
  const det=$.node($.depth-2),destino=$.before($.depth-2)+det.nodeSize,seg=doc.resolve(destino).nodeAfter,S=TT.pm.state,off=state.selection.from-b.pos,tam=b.node.nodeSize;
  const tr=state.tr,junta=seg&&seg.type===lista.type;
  if(junta)tr.insert(destino+1,b.node);else tr.insert(destino,lista.type.create(null,b.node));   // (depois do toggle: não mexe nas posições de antes)
  const passos=tr.steps.length;
  if(lista.childCount>1)tr.delete(b.pos,b.pos+tam);
  else if(avo.childCount===1)tr.replaceWith(listaPos,listaPos+lista.nodeSize,state.schema.nodes.paragraph.create());   // único filho: o toggle fica com um parágrafo vazio
  else tr.delete(listaPos,listaPos+lista.nodeSize);
  try{tr.setSelection(S.TextSelection.create(tr.doc,tr.mapping.slice(passos).map(destino+1)+Math.min(off,tam-1)))}catch(e){}
  view.dispatch(tr.scrollIntoView());return true;
}
// 1.53: seleção no bloco recém-posto em `pos`: texto no mesmo ponto de antes; imagem/divisória selecionada.
function ntSelBloco(tr,pos,node,off){const S=TT.pm.state;try{tr.setSelection(node.isTextblock?S.TextSelection.create(tr.doc,pos+1+Math.min(Math.max(off,0),node.content.size)):S.NodeSelection.create(tr.doc,pos))}catch(e){}}
// 1.53: Shift+Tab num bloco que é filho (2º em diante) de um item de lista: sai para logo depois da lista; os itens que vinham depois dele formam outra lista.
function ntSaiDoItem(ed,b){
  const {state,view}=ed,doc=state.doc,$=doc.resolve(b.pos),item=$.parent,lista=$.node($.depth-1),iItem=$.index($.depth-1),listaPos=$.before($.depth-1);
  const tam=b.node.nodeSize,off=state.selection.from-b.pos,itemPos=$.before(),itemNovo=item.type.create(item.attrs,item.content.cut(0,b.pos-$.start())),
    resto=item.content.cut(b.pos-$.start()+tam);
  // (o bloco sai; o que vinha depois dele no mesmo item e os itens seguintes viram uma nova lista logo depois dele)
  const seguintes=[];if(resto.childCount)seguintes.push(item.type.create(item.attrs,resto));
  for(let i=iItem+1;i<lista.childCount;i++)seguintes.push(lista.child(i));
  const partes=[lista.copy(lista.content.cut(0,itemPos-$.start($.depth-1)).addToEnd(itemNovo)),b.node];
  if(seguintes.length)partes.push(lista.type.create({...lista.attrs,id:null},seguintes));
  const tr=state.tr.replaceWith(listaPos,listaPos+lista.nodeSize,partes);
  ntSelBloco(tr,listaPos+partes[0].nodeSize,b.node,off);
  view.dispatch(tr.scrollIntoView());return true;
}
function ntAninha(ed,b,sai){
  if(NT_ITENS.includes(b.node.type.name)){
    const t=b.node.type.name,dentro=ed.state.selection.from>=b.pos&&ed.state.selection.from<=b.pos+b.node.nodeSize;
    if(sai){
      if(ntItemSaiToggle(ed,b))return true;
      if(!dentro)ed.chain().focus().setTextSelection(b.pos+2).run();
      return ed.chain().focus().liftListItem(t).run()||true;
    }
    if(!dentro)ed.chain().focus().setTextSelection(b.pos+2).run();
    return ed.can().sinkListItem(t)?ed.chain().focus().sinkListItem(t).run()||true:ntItemParaToggle(ed,b)||true;
  }
  const {state}=ed,doc=state.doc;
  if(!sai){
    if(b.idx===0)return false;const ant=b.pai.child(b.idx-1);
    if(NT_LISTAS.includes(ant.type.name))return ntMovePara(ed,b,b.pos-2),true;   // 1.53: vira filho do último item da lista anterior
    if(ant.type.name!=='details')return ntBselRecuo(ed.view,[{from:b.pos,node:b.node}],1,null);   // 1.57: qualquer outro bloco ganha recuo (vira filho do anterior, como no Notion)
    const ini=b.pos-ant.nodeSize,fimConteudo=ini+ant.nodeSize-2,conteudo=ant.lastChild;
    const soVazio=conteudo.childCount===1&&conteudo.firstChild.type.name==='paragraph'&&!conteudo.firstChild.content.size;
    ntAbertoSalva(ant.attrs.id,true);const domAntes=ed.view.nodeDOM(ini);if(domAntes instanceof Element)ntPoeAberto(domAntes,true);
    if(soVazio){   // o parágrafo vazio que o toggle novo traz é substituído
      const {view}=ed,tr=state.tr,tam=b.node.nodeSize,off=state.selection.from-b.pos,S=TT.pm.state,dest=fimConteudo-conteudo.firstChild.nodeSize;
      tr.delete(b.pos,b.pos+tam);tr.replaceWith(dest,fimConteudo,b.node);
      try{tr.setSelection(state.selection.node?S.NodeSelection.create(tr.doc,dest):S.TextSelection.create(tr.doc,dest+Math.min(off,tam-1)))}catch(e){}
      view.dispatch(tr.scrollIntoView());
    }else ntMovePara(ed,b,fimConteudo);
    const dom=ed.view.nodeDOM(ini);if(dom instanceof Element)ntPoeAberto(dom,true);
    return true;
  }
  if((b.node.attrs?.indent||0)>0)return ntBselRecuo(ed.view,[{from:b.pos,node:b.node}],-1,null);   // 1.57: tira um nível de recuo
  if(ntEhItem(b.pai))return ntSaiDoItem(ed,b);   // 1.53: filho de um item de lista sai para depois da lista
  if(b.pai.type.name!=='detailsContent')return false;
  const $p=doc.resolve(b.pos),det=$p.before($p.depth-1),detNode=doc.nodeAt(det);
  if(b.pai.childCount===1){   // único filho: o toggle fica com um parágrafo vazio
    const {view}=ed,tr=state.tr,tam=b.node.nodeSize,off=state.selection.from-b.pos,S=TT.pm.state,destino=det+detNode.nodeSize;
    tr.insert(destino,b.node);tr.replaceWith(b.pos,b.pos+tam,state.schema.nodes.paragraph.create());
    try{tr.setSelection(S.TextSelection.create(tr.doc,destino+Math.min(off,tam-1)))}catch(e){}
    view.dispatch(tr.scrollIntoView());return true;
  }
  ntMovePara(ed,b,det+detNode.nodeSize);return true;
}
// Seleção numa tabela (e fora de lista dentro da célula): Tab/Shift+Tab são da tabela (próxima/anterior célula).
function ntNaTabela(state){
  const $=state.selection.$from;
  for(let d=$.depth;d>=0;d--){const t=$.node(d).type.name;if(t==='listItem'||t==='taskItem')return false;if(t==='table')return true}
  return false;
}
function ntTab(ed,sai){
  const grupo=ntBselPos(ed.state);if(grupo.length){ntBselTab(ed,grupo,sai);return true}   // blocos selecionados por retângulo: o grupo todo
  if(ntNaTabela(ed.state))return false;
  const sel=ed.state.selection,b=sel.node?ntBlocoPos(ed.state.doc,sel.from):ntBlocoEm(ed.state.doc,sel.from);   // na linha do toggle, o bloco é o toggle inteiro
  if(b)ntAninha(ed,b,sai);return true;   // sempre consome Tab: não sai do editor
}

// ===== Tabela: minibarra acima da tabela quando o cursor está nela =====
const NT_TAB_ACOES=[['linha+','+ Linha','Adicionar linha abaixo',e=>e.addRowAfter()],['linha-','− Linha','Remover linha',e=>e.deleteRow()],
  ['col+','+ Coluna','Adicionar coluna à direita',e=>e.addColumnAfter()],['col-','− Coluna','Remover coluna',e=>e.deleteColumn()],['apagar',`${NT_SVG.trash} Tabela`,'Apagar tabela',e=>e.deleteTable()]];
function ntTabelaBarra(c){
  const b=document.createElement('div');b.className='nt-tabbar';b.contentEditable='false';b.hidden=true;b.setAttribute('role','toolbar');b.setAttribute('aria-label','Tabela');
  b.innerHTML=NT_TAB_ACOES.map(([k,t,d])=>`<button type="button" data-a="${k}" title="${d}" aria-label="${d}">${t}</button>`).join('');
  c.el.appendChild(b);c.tabBarra=b;
  b.addEventListener('mousedown',e=>e.preventDefault());
  b.addEventListener('click',e=>{const k=e.target.closest('[data-a]')?.dataset.a,a=NT_TAB_ACOES.find(x=>x[0]===k);if(!a||!c.ed)return;a[3](c.ed.chain().focus()).run();setTimeout(pinta,0)});
  function pinta(){
    if(!c.ed||!c.el.contains(b)){return}
    const st=c.ed.state,$=st.selection.$from;let d=$.depth;while(d>0&&$.node(d).type.name!=='table')d--;
    if(!d||!c.ed.isFocused){b.hidden=true;return}
    const dom=c.ed.view.nodeDOM($.before(d));if(!(dom instanceof Element)){b.hidden=true;return}
    const r=dom.getBoundingClientRect(),rc=c.el.getBoundingClientRect();
    b.hidden=false;b.style.top=Math.max(0,r.top-rc.top-b.offsetHeight-4)+'px';b.style.left=Math.max(0,Math.min(r.left-rc.left,rc.width-b.offsetWidth))+'px';
  }
  for(const ev of ['selectionUpdate','update','focus','blur'])c.ed.on(ev,()=>{clearTimeout(c._tabT);c._tabT=setTimeout(pinta,ev==='blur'?150:0)});
}

// ===== Envio de imagem: reduz (1600 px, JPEG 0,82), guarda no cache local e envia em fila para imagens/nota-<id>.jpg =====
const NT_IMG_PEND_LS='bcbr_img_pend',NT_IMG_ENVIANDO=new Set();
let ntImgFila=Promise.resolve(),ntDrenandoImgs=false;
function ntImgPendLista(){try{const l=JSON.parse(localStorage.getItem(NT_IMG_PEND_LS)||'[]');return Array.isArray(l)?l:[]}catch(e){return []}}
if(typeof window!=='undefined')window.ntImgsPendentes=()=>ntImgPendLista();
function ntImgPendMarca(nome,pend){
  if(!nome)return;
  try{
    const l=ntImgPendLista().filter(x=>x!==nome);
    if(pend)l.push(nome);
    if(l.length)localStorage.setItem(NT_IMG_PEND_LS,JSON.stringify(l));
    else localStorage.removeItem(NT_IMG_PEND_LS);
  }catch(e){}
}
function ntImgMarcaEnvio(nome,ativo){
  if(!nome)return;
  if(ativo)NT_IMG_ENVIANDO.add(nome);else NT_IMG_ENVIANDO.delete(nome);
  if(typeof document==='undefined')return;
  document.querySelectorAll('.nt-img-wrap').forEach(w=>{
    if(w.dataset.img!==nome)return;
    w.classList.toggle('enviando',ativo);
    const ph=w.querySelector('.nt-img-ph');
    if(ativo&&!ph){const el=document.createElement('span');el.className='nt-img-ph';el.innerHTML='<span class="nt-giro"></span>Salvando…';w.appendChild(el)}
    else if(!ativo&&ph)ph.remove();
  });
}
async function ntImgSalvaCache(nome,blob){
  window.BCBR?.imgRegistra?.(nome,blob);
  try{await(await caches.open('bcbr-img')).put('./img/'+nome,new Response(blob,{headers:{'Content-Type':blob.type||'image/jpeg'}}))}catch(e){}
}
// 29/12/2026 (regra do Artur): imagem nunca perde qualidade visível. Guarda o arquivo original como veio (JPEG, PNG, GIF, WebP, SVG, AVIF);
// só regrava acima de 8 MB, em JPEG 0,95 e até 4096 px no maior lado (perda de ~1–2%, invisível ao olho). Formato que o site não mostra vira PNG, sem perda.
const NT_IMG_ORIG_MAX=8*1024*1024,NT_IMG_LADO=4096;
async function ntImgTipo(blob){
  try{
    const b=new Uint8Array(await blob.slice(0,12).arrayBuffer());
    if(b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF)return 'image/jpeg';
    if(b[0]===0x89&&b[1]===0x50&&b[2]===0x4E&&b[3]===0x47)return 'image/png';
    if(b[0]===0x47&&b[1]===0x49&&b[2]===0x46)return 'image/gif';
    if(b[0]===0x52&&b[1]===0x49&&b[2]===0x46&&b[3]===0x46&&b[8]===0x57&&b[9]===0x45&&b[10]===0x42&&b[11]===0x50)return 'image/webp';
  }catch(e){}
  return /^image\/(svg\+xml|avif)$/.test(blob?.type||'')?blob.type:'';
}
const ntImgExt=b=>({'image/png':'png','image/gif':'gif','image/webp':'webp','image/svg+xml':'svg','image/avif':'avif'})[b?.type]||'jpg';
async function ntImgComprime(blob){
  const tipo=await ntImgTipo(blob);
  if(tipo&&blob.size<=NT_IMG_ORIG_MAX)return blob.type===tipo?blob:new Blob([blob],{type:tipo});
  let w=0,h=0,src=null,fecha=()=>{};
  try{
    if(typeof createImageBitmap==='function'){
      const b=await createImageBitmap(blob);w=b.width;h=b.height;src=b;fecha=()=>b.close?.();
    }else throw 0;
  }catch(e){
    try{
      const u=URL.createObjectURL(blob);
      const im=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=no;i.src=u});
      w=im.naturalWidth||im.width;h=im.naturalHeight||im.height;src=im;fecha=()=>URL.revokeObjectURL(u);
    }catch(x){return blob}
  }
  try{
    if(!w||!h)return blob;
    const grande=blob.size>NT_IMG_ORIG_MAX,k=grande?Math.min(1,NT_IMG_LADO/Math.max(w,h)):1;
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
    const x=c.getContext('2d');
    if(grande){x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height)}
    x.drawImage(src,0,0,c.width,c.height);
    const out=await new Promise((ok,no)=>c.toBlob(r=>r?ok(r):no(new Error('imagem')),grande?'image/jpeg':'image/png',grande?0.95:undefined));
    return out||blob;
  }catch(e){return blob}finally{fecha()}
}
// 1.76.0: reserva de cota. A leitura (service worker, imagens, sync) usa a mesma cota de 5000 chamadas/h do GitHub;
// envios em massa (importação, fila de imagens) pausam quando restam menos de NT_COTA_MIN e retomam após o reset.
const NT_COTA_MIN=1500;
function ntCotaDecide(cota,agora,min=NT_COTA_MIN){
  if(!cota||!Number.isFinite(cota.rest)||cota.rest>=min)return {pausa:false};
  const ate=(+cota.reset||0)*1000;   // x-ratelimit-reset vem em segundos; reset já passado = cota renovada (a medida guardada está velha)
  return !ate||ate<=agora?{pausa:false}:{pausa:true,ate};
}
async function ntCotaEspera(aviso,checa){
  for(;;){
    checa?.();const d=ntCotaDecide(typeof window!=='undefined'?window.BCBR?.cota:null,Date.now());
    if(!d.pausa){aviso?.('');return}
    const hm=window.BCBR?.fmtHora?window.BCBR.fmtHora(d.ate):new Date(d.ate).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
    aviso?.('Pausado para não gastar a cota do GitHub — continua às '+hm);
    await new Promise(r=>setTimeout(r,Math.max(1000,Math.min(15000,d.ate-Date.now()+1000))));
  }
}
async function ntImgEnvia(blob,nomeOpt,opcoes){
  if(opcoes?.cota)await ntCotaEspera(opcoes.aviso,opcoes.checa);   // só envios em massa esperam; colar uma imagem no editor não trava
  const nome=nomeOpt||('nota-'+smId()+'.'+ntImgExt(blob));
  await ntImgSalvaCache(nome,blob);
  const b64=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=no;r.readAsDataURL(blob)});
  const tarefa=async()=>{
    const esperas=[0,800,2000,4000];let ult;
    for(let i=0;i<esperas.length;i++){
      if(esperas[i])await new Promise(r=>setTimeout(r,esperas[i]));
      try{
        await BCBR.api(`/repos/${BCBR.REPO}/contents/imagens/${nome}`,{method:'PUT',body:JSON.stringify({message:'nota: imagem',content:b64,branch:'main'})});
        return nome;
      }catch(e){
        ult=e;
        if(e?.chave||e?.limite||e?.status===401||e?.status===403)throw e;
        if(e?.status===422){
          try{await BCBR.api(`/repos/${BCBR.REPO}/contents/imagens/${nome}`);return nome}catch(x){}
        }
        const trans=!e?.status||[409,422,500,502,503,504].includes(e.status);
        if(!trans||i===esperas.length-1)throw e;
      }
    }
    throw ult;
  };
  const p=ntImgFila.then(tarefa,tarefa);
  ntImgFila=p.catch(()=>{});
  return p;
}
async function ntDrenaImgsPendentes(){
  if(ntDrenandoImgs||(typeof navigator!=='undefined'&&navigator.onLine===false))return;
  const lista=ntImgPendLista();if(!lista.length)return;
  ntDrenandoImgs=true;
  try{
    const cache=await caches.open('bcbr-img');
    for(const nome of lista){
      try{
        const r=(await cache.match('./img/'+nome))||(await cache.match('./img/'+encodeURIComponent(nome)));
        if(!r||!r.ok){ntImgPendMarca(nome,false);continue}
        const blob=await r.blob();
        await ntImgEnvia(blob,nome,{cota:true});
        ntImgPendMarca(nome,false);
      }catch(e){
        if(e?.chave||e?.limite||e?.status===401||e?.status===403||!e?.status)break;
      }
    }
  }catch(e){}finally{ntDrenandoImgs=false}
}
if(typeof window!=='undefined')window.addEventListener('online',()=>ntDrenaImgsPendentes());
function ntNomeImg(src){const m=/(?:^|\/)img\/([^/?#]+)$/.exec(String(src||''));return m?decodeURIComponent(m[1]):''}

// ===== Editor =====
const NT_PH=()=>NT.phKey||(NT.phKey=new TT.pm.state.PluginKey('ntImagemEnviando'));
// Marcador "Enviando imagem…" (decoração, fora do documento): acompanha o texto digitado enquanto a imagem sobe.
function ntPluginEnvio(){
  const {Plugin}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view;
  return new Plugin({key:NT_PH(),state:{init:()=>DecorationSet.empty,apply(tr,set){
    set=set.map(tr.mapping,tr.doc);const m=tr.getMeta(NT_PH());
    if(m?.add){const el=document.createElement('div');el.className='nt-img-ph';el.contentEditable='false';el.innerHTML='<span class="nt-giro"></span>Enviando imagem…';set=set.add(tr.doc,[Decoration.widget(m.add.pos,el,{id:m.add.id,side:-1})])}
    if(m?.remove)set=set.remove(set.find(undefined,undefined,s=>s.id===m.remove));
    return set}},props:{decorations(s){return NT_PH().getState(s)}}});
}
const ntPhPos=(state,id)=>NT_PH().getState(state).find(undefined,undefined,s=>s.id===id)[0]?.from??null;
// Onde entra a imagem: depois do bloco do cursor (ou dentro do toggle aberto, se estiver no título dele).
function ntPontoImagem(state,pos,view){
  const posClamped=Math.max(0,Math.min(pos,state.doc.content.size));
  const $p=state.doc.resolve(posClamped),tipo=state.schema.nodes.image;
  const sel=state.selection;
  if(sel?.node&&sel.from===posClamped&&sel.to<=state.doc.content.size){
    const $s=state.doc.resolve(sel.to);
    if(!$s.parent.isTextblock&&$s.parent.canReplaceWith($s.index(),$s.index(),tipo))return sel.to;
  }
  if(!$p.parent.isTextblock&&$p.parent.canReplaceWith($p.index(),$p.index(),tipo))return posClamped;
  if($p.parent.type.name==='detailsSummary'){
    const dDet=$p.depth-1,detPos=$p.before(dDet),det=$p.node(dDet);
    if(view?.nodeDOM(detPos)?.classList?.contains('is-open')){
      const cont=det.lastChild;
      if(cont?.canReplaceWith(cont.childCount,cont.childCount,tipo))return detPos+1+det.firstChild.nodeSize+1+cont.content.size;
    }
  }
  for(let d=$p.depth;d>=1;d--){const pai=$p.node(d-1),i=$p.indexAfter(d-1);if(pai.canReplaceWith(i,i,tipo))return $p.after(d)}
  return state.doc.content.size;
}
// 1.49: Ctrl+C com uma imagem selecionada copia a IMAGEM (PNG; o JPEG do repositório é convertido pelo canvas).
async function ntImgPng(img){
  const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
  c.getContext('2d').drawImage(img,0,0);
  return new Promise((ok,no)=>c.toBlob(r=>r?ok(r):no(new Error('png')),'image/png'));
}
// 1.56: copiar blocos/células com imagens (Ctrl+C/Ctrl+X, grupo do retângulo ou seleção normal): text/html com <img> em data URL na ordem dos blocos (e data-nt-src com o
// ./img/ original, para colar de volta nas Notas como bloco de imagem), text/plain só com o texto; uma imagem sozinha também vai como image/png. Grupo sem imagem também usa este caminho (menu 1.59); texto nativo segue a cópia normal.
const ntImgPronta=img=>img.complete&&img.naturalWidth?Promise.resolve():new Promise((ok,no)=>{img.addEventListener('load',ok,{once:true});img.addEventListener('error',no,{once:true})});
async function ntImgBlobDe(src,el){
  if(el instanceof HTMLImageElement&&el.complete&&el.naturalWidth){
    return new Promise((ok,no)=>{const c=document.createElement('canvas');c.width=el.naturalWidth;c.height=el.naturalHeight;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(el,0,0);c.toBlob(b=>b?ok(b):no(new Error('blob')),'image/jpeg',0.9)});
  }
  const nome=ntNomeImg(src);
  try{
    const cache=await caches.open('bcbr-img');
    const hit=(src&&await cache.match(src))||(nome&&((await cache.match('./img/'+encodeURIComponent(nome)))||(await cache.match('./img/'+nome))));
    if(hit&&hit.ok)return hit.blob();
  }catch(e){}
  const pronta=(nome&&window.BCBR?.imgPronta?.(nome))||(el instanceof HTMLImageElement&&(el.currentSrc||el.src))||src;
  const r=await fetch(pronta);if(!r.ok)throw new Error('img');
  return r.blob();
}
async function ntImgParaPng(src,el){
  if(el instanceof HTMLImageElement){
    try{await ntImgPronta(el);if(el.naturalWidth)return ntImgPng(el)}catch(e){}
  }
  const blob=await ntImgBlobDe(src,null);
  if(blob.type==='image/png')return blob;
  const u=URL.createObjectURL(blob);
  try{
    const im=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=no;i.src=u});
    return ntImgPng(im);
  }finally{URL.revokeObjectURL(u)}
}
async function ntImgDados(img,src){
  if(img instanceof HTMLImageElement){
    try{
      await ntImgPronta(img);
      const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0);
      return c.toDataURL('image/jpeg',0.9);
    }catch(e){}
  }
  const blob=await ntImgBlobDe(src,null);
  return new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=no;r.readAsDataURL(blob)});
}
const NT_SEM_MARCADOR_COPIA=new Set(['notas usg','notas tc','notas rm']);
function ntPaginaSemMarcadorCopia(c){
  const t=String(c?.paginaDados?.titulo||'');
  const k=typeof norm==='function'?norm(t):t.toLowerCase().trim();
  return NT_SEM_MARCADOR_COPIA.has(k);
}
function ntRemoveMarcadoresHTML(dom){
  const uls=[...dom.querySelectorAll('ul:not([data-type="taskList"])')].reverse();
  if(!uls.length)return false;
  const bloco=new Set(['P','DIV','H1','H2','H3','H4','H5','H6','BLOCKQUOTE','PRE','TABLE','HR','UL','OL']);
  for(const ul of uls){
    const frag=document.createDocumentFragment();
    for(const li of [...ul.children]){
      if(li.tagName!=='LI'){frag.appendChild(li);continue}
      let p=null;
      const flush=()=>{if(p){frag.appendChild(p);p=null}};
      for(const f of [...li.childNodes]){
        if(f.nodeType===1&&bloco.has(f.tagName)){flush();frag.appendChild(f)}
        else{if(!p)p=document.createElement('p');p.appendChild(f)}
      }
      flush();
    }
    ul.replaceWith(frag);
  }
  return true;
}
function ntCopiaSemMarcador(c,v,e,corta){
  const st=v.state;
  if(!ntPaginaSemMarcadorCopia(c)||st.selection.empty||!e?.clipboardData)return false;
  const {dom,text}=v.serializeForClipboard(st.selection.content());
  if(!ntRemoveMarcadoresHTML(dom))return false;
  e.clipboardData.setData('text/html',dom.innerHTML);
  e.clipboardData.setData('text/plain',text);
  e.preventDefault();
  if(corta)v.dispatch(st.tr.deleteSelection().scrollIntoView());
  return true;
}
let ntCopiaBarT=0;
function ntCopiaBarra(imgs){
  clearTimeout(ntCopiaBarT);
  document.getElementById('nt_copia_bar')?.remove();
  if(!imgs?.length||typeof document==='undefined')return;
  const bar=document.createElement('div');bar.id='nt_copia_bar';bar.className='nt-copia-bar';bar.setAttribute('role','region');bar.setAttribute('aria-label','Fotos copiadas');
  const fecha=()=>{clearTimeout(ntCopiaBarT);bar.remove()};
  const arma=()=>{clearTimeout(ntCopiaBarT);ntCopiaBarT=setTimeout(fecha,20000)};
  const lbl=document.createElement('span');lbl.className='nt-cp-lbl';lbl.textContent='Copiado · Fotos p/ chat:';
  bar.appendChild(lbl);
  imgs.forEach(({src,el},i)=>{
    const bt=document.createElement('button');bt.type='button';bt.className='nt-cp-foto';bt.dataset.i=String(i);
    const nome=ntNomeImg(src);
    const thumb=(el instanceof HTMLImageElement&&(el.currentSrc||el.src))||(nome&&window.BCBR?.imgPronta?.(nome))||src||'';
    const im=document.createElement('img');im.alt='';im.src=thumb;
    const sp=document.createElement('span');sp.textContent=`Foto ${i+1}`;
    bt.append(im,sp);
    bt.addEventListener('click',async()=>{
      arma();
      try{
        await navigator.clipboard.write([new ClipboardItem({'image/png':ntImgParaPng(src,el)})]);
        bt.classList.add('ok');sp.textContent=`✓ Foto ${i+1}`;
      }catch(x){toast('Não consegui copiar a foto.')}
    });
    bar.appendChild(bt);
  });
  if(imgs.length>=2){
    const bx=document.createElement('button');bx.type='button';bx.className='nt-cp-bx';bx.textContent=`Baixar (${imgs.length})`;
    bx.addEventListener('click',async()=>{
      arma();
      for(let i=0;i<imgs.length;i++){
        try{
          const b=await ntImgBlobDe(imgs[i].src,imgs[i].el),u=URL.createObjectURL(b),a=document.createElement('a');
          a.href=u;a.download=`foto-${i+1}.jpg`;document.body.appendChild(a);a.click();a.remove();
          setTimeout(()=>URL.revokeObjectURL(u),4000);
        }catch(x){}
        if(i<imgs.length-1)await new Promise(r=>setTimeout(r,120));
      }
    });
    bar.appendChild(bx);
  }
  const x=document.createElement('button');x.type='button';x.className='nt-cp-x';x.setAttribute('aria-label','Fechar');x.textContent='×';
  x.addEventListener('click',fecha);
  bar.appendChild(x);
  ntPilhaPoe(bar);
  arma();
}
function ntCopiaRica(c,e,corta){
  const ed=c.ed;if(!ed||!navigator.clipboard?.write||!window.ClipboardItem)return false;
  ntLazySel(c);
  const v=ed.view,st=v.state,grupo=ntBselPos(st),{Slice,Fragment}=TT.pm.model,faixas=[];let slice;
  if(grupo.length){const rs=ntBselIntervalos(st.doc,grupo);slice=new Slice(Fragment.from(ntBselNos(st.doc,rs)),0,0);rs.forEach(r=>faixas.push([r.from,r.to]))}
  else{if(st.selection.empty)return false;slice=st.selection.content();st.selection.ranges.forEach(r=>faixas.push([r.$from.pos,r.$to.pos]))}
  const pos=[];faixas.forEach(([de,ate])=>st.doc.nodesBetween(de,ate,(n,p)=>{if(n.type.name==='image'&&!pos.includes(p))pos.push(p)}));
  if(!pos.length&&!grupo.length)return false;
  pos.sort((a,b)=>a-b);
  const ntImgDom=el=>el instanceof HTMLImageElement?el:el?.querySelector?.('img.nt-img')||null;
  const imgs=pos.map(p=>({src:st.doc.nodeAt(p)?.attrs?.src||'',el:ntImgDom(v.nodeDOM(p))}));
  const {dom,text}=v.serializeForClipboard(slice),solo=pos.length===1&&slice.content.childCount===1&&slice.content.firstChild.type.name==='image';
  if(ntPaginaSemMarcadorCopia(c))ntRemoveMarcadoresHTML(dom);
  const html=(async()=>{
    await Promise.all([...dom.querySelectorAll('img')].map(async(im,i)=>{const info=imgs[i];if(!info)return;
      try{const src=im.getAttribute('src')||info.src;im.setAttribute('src',await ntImgDados(info.el,src));im.setAttribute('data-nt-src',src)}catch(x){}}));
    return new Blob([dom.innerHTML],{type:'text/html'});
  })();
  const itens={'text/html':html,'text/plain':new Blob([text],{type:'text/plain'})};
  if(solo)itens['image/png']=ntImgParaPng(imgs[0].src,imgs[0].el);
  e?.preventDefault();
  const docOrig=st.doc;
  navigator.clipboard.write([new ClipboardItem(itens)]).then(()=>{
    if(corta){
      if(v.isDestroyed||v.state.doc!==docOrig){toast('Copiado (o texto mudou; não apaguei para não perder edição).');return}
      if(grupo.length)ntBselApaga(v,grupo);else v.dispatch(v.state.tr.deleteSelection().scrollIntoView());
      toast(solo?'Imagem recortada.':'Recortado.');
      return;
    }
    if(imgs.length&&!solo)ntCopiaBarra(imgs);
    else toast(solo?'Imagem copiada.':'Copiado.');
  },()=>toast('Não consegui copiar.'));
  return true;
}
// 2.9.1: imagem colada entra em 45% nas Notas (lado a lado, sem encolher recorte pequeno) e em 100% nas pastas Atlas e Aulas
const NT_IMG_PADRAO=45;
function ntImgLarguraPadrao(c){return ntPaginaAtlasOuAulas(c)?100:NT_IMG_PADRAO}
async function ntInsereImagem(arquivo,pos,c=NT){
  const ed=c.ed;if(!ed||!arquivo)return;
  const posAlvo=pos??ed.state.selection.from;
  const blob=await ntImgComprime(arquivo);
  if(!c.ed)return;
  const nome='nota-'+smId()+'.'+ntImgExt(blob);
  await ntImgSalvaCache(nome,blob);
  if(!c.ed)return;
  ntImgMarcaEnvio(nome,true);
  const larg=ntImgLarguraPadrao(c);
  const st=c.ed.state,p=ntPontoImagem(st,posAlvo,c.ed.view),tr=st.tr;
  const no=st.schema.nodes.image.create({src:'./img/'+nome,largura:larg}),antes=tr.doc.resolve(p).nodeBefore;   // 2.9.0: colada menor (substitui os 100% em toggle da 1.80)
  let posNo=p;
  if(antes?.type.name==='paragraph'&&!antes.content.size){
    const $a=tr.doc.resolve(p-antes.nodeSize);
    if($a.parent.canReplaceWith($a.index(),$a.index()+1,no.type)){posNo=p-antes.nodeSize;tr.replaceWith(posNo,p,no)}
    else tr.insert(p,no);
  }else tr.insert(p,no);
  try{tr.setSelection(TT.pm.state.NodeSelection.create(tr.doc,posNo))}catch(x){}   // 1.67: a imagem recém-anexada fica selecionada
  c.ed.view.dispatch(tr.scrollIntoView());
  try{
    const nomeFinal=await ntImgEnvia(blob,nome);
    if(nomeFinal&&nomeFinal!==nome&&c.ed){
      const doc=c.ed.state.doc,tr2=c.ed.state.tr;let trocou=false;
      doc.descendants((n,np)=>{if(n.type.name==='image'&&n.attrs.src==='./img/'+nome){tr2.setNodeMarkup(np,undefined,{...n.attrs,src:'./img/'+nomeFinal});trocou=true}});
      if(trocou)c.ed.view.dispatch(tr2);
    }
    ntImgPendMarca(nome,false);ntImgMarcaEnvio(nome,false);
  }catch(e){
    ntImgMarcaEnvio(nome,false);
    if(e?.chave){toast('A chave do GitHub foi recusada (401).');return}
    ntImgPendMarca(nome,true);
    toast('Imagem salva neste aparelho; será enviada assim que conectar.');
  }
}
// 1.90.0: várias imagens em sequência no ponto do cursor (mesmo caminho de compressão/envio de uma só); erro numa não cancela as outras
async function ntInsereImagens(arquivos,pos,c=NT){
  const n=arquivos.length;
  for(let k=0;k<n;k++){
    if(!c.ed)return;
    if(n>1)toast(`Enviando ${k+1}/${n}…`);
    try{
      if(k>0){ntImgSelEnter(c.ed.view);pos=c.ed.state.selection.from}
      await ntInsereImagem(arquivos[k],pos,c);
    }catch(e){toast(`Não consegui inserir a imagem ${k+1}.`)}
  }
}
function ntEscolheImagem(c=NT){
  // 1.49: o seletor fica no body (fora do editor, que pode ser redesenhado) e é aberto direto no gesto do usuário (galeria/câmera no celular).
  const sel=c.ed.state.selection;
  c.posImg=sel.node?sel.to:sel.from;
  let i=document.getElementById('nt_arquivo');
  if(!i){i=document.createElement('input');i.type='file';i.accept='image/*';i.id='nt_arquivo';i.className='nt-arquivo';i.tabIndex=-1;i.setAttribute('aria-hidden','true');document.body.appendChild(i);
    i.multiple=true;   // 1.90.0: várias imagens de uma vez
    const ok=()=>{const fs=[...i.files];i.value='';const k=i._c;if(fs.length&&k?.ed)ntInsereImagens(fs,k.posImg,k)};
    i.addEventListener('change',ok);i.addEventListener('input',()=>{if(i.files[0])ok()})}
  i._c=c;i.click();
}
// 1.86.0: celular — toque na imagem abre o visualizador (zoom por pinca, arrastar, fechar com X/deslizar); a selecao da imagem continua normal
function ntImgToque(c,e){
  if(!window.matchMedia?.('(max-width:600px)').matches||e.button||typeof zoom!=='function')return;
  if(c&&Date.now()-(c._imgDragAt||0)<450)return;
  const img=e.target.closest?.('img.nt-img');if(!img)return;
  const u=img.currentSrc||img.src;let lista=[],idx=0;
  try{lista=ntImgsPagina(c);const nome=img.closest('.nt-img-wrap')?.dataset?.img||'';idx=lista.findIndex(x=>(nome&&x.nome===nome)||x.src===u)}catch(x){lista=[]}
  zoom(u,lista.length?lista:null,idx>=0?idx:0);
}
// 1.86.0: com uma imagem selecionada (NodeSelection), Enter e colar SUBSTITUEM a imagem por um paragrafo vazio (Ctrl+Z desfaz); devolve true se substituiu
function ntImgSelSubstitui(v){
  const st=v.state,s=st.selection;
  if(!s.node||s.node.type.name!=='image')return false;
  const tr=st.tr.replaceSelectionWith(st.schema.nodes.paragraph.create());
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,s.from+1))}catch(x){}
  v.dispatch(tr.scrollIntoView());return true;
}
// 1.90.0: Enter com a imagem selecionada NÃO apaga a imagem: cria um parágrafo vazio logo depois e põe o cursor nele
function ntImgSelEnter(v){
  const st=v.state,s=st.selection;
  if(!s.node||s.node.type.name!=='image')return false;
  const tr=st.tr.insert(s.to,st.schema.nodes.paragraph.create());
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,s.to+1))}catch(x){return false}
  v.dispatch(tr.scrollIntoView());return true;
}
// 2.16.0: teclado virtual do Android (keyCode 229): o Enter chega como beforeinput insertParagraph/insertLineBreak; mesmo efeito do Enter do PC, sem duplicar (se o keydown ja tratou, o beforeinput nem dispara)
function ntImgSelBeforeInput(v,e){if(e.inputType!=='insertParagraph'&&e.inputType!=='insertLineBreak')return false;if(!ntImgSelEnter(v))return false;e.preventDefault();return true}
// 1.86.0: pre-carrega (decodifica em segundo plano) as imagens da pagina aberta; os nos da imagem usam o mesmo arquivo ja em cache
const NT_PRE_IMGS=new Set();
// 2.13.0: fila única de pré-carga: TODAS as imagens da página aberta, 6 por vez; o toggle que o usuário vai abrir passa à frente
const NT_FILA=[],NT_FILA_VIVAS=new Set();
function ntPreUrl(s){const nome=ntNomeImg(s);return (nome&&window.BCBR?.imgPronta?.(nome))||s||''}
function ntPreFila(srcs,frente){
  const us=[...new Set(srcs.map(ntPreUrl).filter(Boolean))],novos=[];
  for(const u of us){const k=NT_FILA.indexOf(u);if(k>=0&&frente)NT_FILA.splice(k,1);else if(NT_PRE_IMGS.has(u))continue;NT_PRE_IMGS.add(u);novos.push(u)}
  frente?NT_FILA.unshift(...novos):NT_FILA.push(...novos);
  ntPreAnda();
}
function ntPreAnda(){
  while(NT_FILA_VIVAS.size<6&&NT_FILA.length){
    const u=NT_FILA.shift(),i=new Image();NT_FILA_VIVAS.add(i);
    const fim=()=>{NT_FILA_VIVAS.delete(i);ntPreAnda()};
    i.decoding='async';i.onload=()=>{(i.decode?i.decode():Promise.resolve()).catch(()=>{}).then(fim)};i.onerror=fim;i.src=u;
  }
}
function ntPreImgs(c){if(ntRedeEconomica())return;try{ntPreFila(ntImgsPagina(c).map(x=>x.src),false)}catch(e){}}
// imagens guardadas (ainda não montadas) de um toggle: pré-carrega antes do clique (passar o mouse ou encostar o dedo)
function ntPreToggle(c,id){
  try{const js=c?.lazy?.get(id);if(!js)return;const out=[],anda=o=>{if(!o||typeof o!=='object')return;if(o.type==='image'&&o.attrs?.src)out.push(o.attrs.src);for(const v of Array.isArray(o)?o:Object.values(o))anda(v)};anda(js);if(out.length)ntPreFila(out,true)}catch(e){}
}// 1.86.0: celular — tocar na area vazia da linha do toggle (a direita do texto) abre/fecha; tocar no texto continua editando
function ntTglAreaLivre(sm,clientX,clientY){
  const r=document.createRange();r.selectNodeContents(sm);const rs=[...r.getClientRects()].filter(x=>x.width>0),ult=rs[rs.length-1];
  return !!ult&&clientX>ult.right+12&&clientY>=ult.top-6&&clientY<=ult.bottom+6;
}
function ntTglToque(e,c){
  if(e.button||!window.matchMedia?.('(max-width:600px)').matches)return false;
  if(c&&Date.now()-(c._tglToqAt||0)<450)return false;
  const sm=e.target.closest?.('summary');if(!sm)return false;
  const seta=sm.closest('[data-type="details"]')?.querySelector(':scope>.nt-seta');if(!seta)return false;
  if(!ntTglAreaLivre(sm,e.clientX,e.clientY))return false;
  e.preventDefault();seta.click();return true;
}
// 1.86.0: em tempo ocioso (poucas por vez), pre-carrega as imagens das paginas filhas (blocos-link) e das 2 seguintes na lista, lendo SO o cache local das paginas
const NT_PRE_PGS=new Set();
function ntPreVizinhas(){
  if(ntRedeEconomica())return;
  if(typeof requestIdleCallback!=='function'||typeof SyncNotas==='undefined'||!SyncNotas.lerCachePagina)return;
  const atual=NT.pagina;if(!atual)return;
  let ids=[...document.querySelectorAll('[data-type="pagina-link"]')].map(e=>e.getAttribute('data-pagina')).filter(Boolean);
  try{const l=ntPaginasMeta().filter(p=>!p.oculta).sort(ntPgOrdem),i=l.findIndex(p=>p.id===atual);if(i>=0)ids.push(...l.slice(i+1,i+3).map(p=>p.id))}catch(e){}
  ids=[...new Set(ids)].filter(id=>id!==atual&&!NT_PRE_PGS.has(id)).slice(0,6);
  const um=()=>requestIdleCallback(async()=>{
    const id=ids.shift();if(!id||NT.pagina!==atual)return;NT_PRE_PGS.add(id);
    try{
      const c=await SyncNotas.lerCachePagina(id),srcs=[],anda=o=>{if(!o||typeof o!=='object')return;if(o.type==='image'&&o.attrs?.src)srcs.push(o.attrs.src);for(const v of Array.isArray(o)?o:Object.values(o))anda(v)};
      anda(c?.p?.doc);let n=0;
      for(const s of srcs){const nome=ntNomeImg(s),u=(nome&&window.BCBR?.imgPronta?.(nome))||s;if(!u||NT_PRE_IMGS.has(u))continue;NT_PRE_IMGS.add(u);const i=new Image();i.decoding='async';try{i.fetchPriority='low'}catch(e){}i.src=u;if(++n>=6)break}
    }catch(e){}
    if(ids.length)um();
  },{timeout:4000});
  um();
}
function ntImgsPagina(c){
  const out=[],pilha=[],txt=n=>!n?'':n.type==='text'?(n.text||''):(n.content||[]).map(txt).join('');
  const anda=n=>{
    if(!n||typeof n!=='object')return;
    if(n.type==='details'){
      const sm=(n.content||[]).find(x=>x.type==='detailsSummary'),ct=(n.content||[]).find(x=>x.type==='detailsContent');
      pilha.push(txt(sm).trim());
      if(ct)anda(ct);
      pilha.pop();
      return;
    }
    if(n.type==='image'){
      const nome=ntNomeImg(n.attrs?.src),src=(nome&&window.BCBR?.imgPronta?.(nome))||n.attrs?.src||'';
      out.push({src,nome,desc:pilha.length?pilha[pilha.length-1]:''});
      return;
    }
    for(const f of n.content||[])anda(f);
  };
  const raiz=ntLazyJson(c);
  if(Array.isArray(raiz)){for(const b of raiz)anda(b.conteudo||b)}
  else anda(raiz);
  return out;
}

// Imagem: nó próprio (largura em %, arquivo vem do repositório privado via ./img/…, com o plano B do shim se o service worker falhar).
let ntImgN=0,ntImgT=0;
function ntImgLigarArraste(c,wrap,img,view,getPos){
  const podeDrag=!window.matchMedia?.('(pointer: coarse)').matches;
  wrap._podeDrag=podeDrag;
  wrap.draggable=podeDrag;
  const pegaPos=()=>{if(view.isDestroyed)return null;try{const p=typeof getPos==='function'?getPos():null;return typeof p==='number'?p:null}catch(x){return null}};
  wrap.addEventListener('dragstart',e=>{
    if(!podeDrag||!c?.ed||view.isDestroyed||wrap.classList.contains('resizing')||wrap.classList.contains('erro')||(e.target instanceof Element&&e.target.closest('.nt-img-h,.nt-img-rec,.nt-img-erro'))){e.preventDefault();e.stopPropagation();return}
    e.stopPropagation();
    const pos=pegaPos();
    const no=typeof pos==='number'?view.state.doc.nodeAt(pos):null;
    if(!no||no.type.name!=='image'){e.preventDefault();return}
    const dragId='d'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
    NT_DRAG_BLOCO={c,pos:[pos],ehItensLista:false,dragId};
    if(NT_DRAG_PENDENTES.size>8){const old=NT_DRAG_PENDENTES.keys().next().value;clearTimeout(NT_DRAG_PENDENTES.get(old)?.timer);NT_DRAG_PENDENTES.delete(old)}
    NT_DRAG_PENDENTES.set(dragId,{c,posicoes:[pos],paginaOrigem:c.pagina,docSnap:view.state.doc,timer:setTimeout(()=>NT_DRAG_PENDENTES.delete(dragId),60000)});
    try{
      e.dataTransfer.setData(NT_DRAG_MIME,JSON.stringify({v:1,dragId,abaId:NT_ABA_ID,paginaOrigem:c.pagina,ehItensLista:false,nodes:[no.toJSON()]}));
      e.dataTransfer.setData('text/plain','');
      e.dataTransfer.effectAllowed='copyMove';
    }catch(x){}
    c.el?.classList.add('nt-arrastando');
    const sel=TT.pm.state.NodeSelection.create(view.state.doc,pos);
    view.dispatch(view.state.tr.setSelection(sel));
    view.dragging={slice:sel.content(),move:true};
    ntDragEtiqueta(e,'Imagem');
  });
  wrap.addEventListener('dragend',e=>{e.stopPropagation();NT_DRAG_BLOCO=null;ntLimpaDropVisual();view.dragging=null;if(c)c.grupoArrasto=null});
  let lpTimer=0,dragAtivo=false,startX=0,startY=0,lastX=0,lastY=0,dragPos=null,ultimoAlvo=null,fantasma=null,scrollRaf=0;
  wrap.addEventListener('contextmenu',e=>{if(dragAtivo||lpTimer||(c&&Date.now()-(c._imgDragAt||0)<600))e.preventDefault()});
  const paraScroll=()=>{if(scrollRaf){cancelAnimationFrame(scrollRaf);scrollRaf=0}};
  const passoScroll=()=>{
    if(!dragAtivo||view.isDestroyed){scrollRaf=0;return}
    const h=window.innerHeight||800;
    if(lastY<80)window.scrollBy(0,-Math.max(4,Math.round((80-lastY)/5)));
    else if(lastY>h-90)window.scrollBy(0,Math.max(4,Math.round((lastY-(h-90))/5)));
    else{scrollRaf=0;return}
    scrollRaf=requestAnimationFrame(passoScroll);
  };
  const limpaToque=()=>{
    clearTimeout(lpTimer);lpTimer=0;paraScroll();
    dragAtivo=false;dragPos=null;ultimoAlvo=null;
    if(c)c._imgArrastando=false;
    wrap.classList.remove('nt-img-arrastando');
    fantasma?.remove();fantasma=null;
    ntLimpaDropVisual(c);
  };
  wrap.addEventListener('touchstart',e=>{
    if(!c?.ed||view.isDestroyed||e.touches.length>1||wrap.classList.contains('resizing')||wrap.classList.contains('erro')||(e.target instanceof Element&&e.target.closest('.nt-img-h,.nt-img-rec,.nt-img-erro')))return;
    const t=e.changedTouches?.[0];if(!t)return;
    startX=lastX=t.clientX;startY=lastY=t.clientY;ultimoAlvo=null;dragAtivo=false;
    clearTimeout(lpTimer);
    lpTimer=setTimeout(()=>{
      lpTimer=0;
      const pos=pegaPos();
      if(typeof pos!=='number'||!view.state.doc.nodeAt(pos))return;
      dragPos=pos;dragAtivo=true;c._imgArrastando=true;c._imgDragAt=Date.now();
      try{const sel=TT.pm.state.NodeSelection.create(view.state.doc,pos);view.dispatch(view.state.tr.setSelection(sel))}catch(x){}
      try{navigator.vibrate?.(15)}catch(x){}
      wrap.classList.add('nt-img-arrastando');
      if(c.alcaEl)c.alcaEl.hidden=true;
      fantasma=document.createElement('img');fantasma.className='nt-img-fantasma';
      fantasma.src=img.currentSrc||img.src||'';fantasma.alt='';
      fantasma.style.left=lastX+'px';fantasma.style.top=lastY+'px';
      document.body.appendChild(fantasma);
    },320);
  },{passive:true});
  wrap.addEventListener('touchmove',e=>{
    const t=e.changedTouches?.[0];if(!t)return;
    if(!dragAtivo){
      if(lpTimer&&(e.touches.length>1||Math.hypot(t.clientX-startX,t.clientY-startY)>10)){clearTimeout(lpTimer);lpTimer=0}
      return;
    }
    if(view.isDestroyed){limpaToque();return}
    e.preventDefault();e.stopPropagation();
    lastX=t.clientX;lastY=t.clientY;
    if(fantasma){fantasma.style.left=lastX+'px';fantasma.style.top=lastY+'px'}
    const hitEl=document.elementFromPoint(lastX,lastY);
    ultimoAlvo=ntCalculaAlvoDrop(view,{clientX:lastX,clientY:lastY,target:hitEl},[dragPos],false);
    ntMostraIndicadorDrop(c,ultimoAlvo);
    const h=window.innerHeight||800;
    if((lastY<80||lastY>h-90)&&!scrollRaf)scrollRaf=requestAnimationFrame(passoScroll);
  },{passive:false});
  const fimToque=e=>{
    const foiDrag=dragAtivo,alvo=ultimoAlvo,posSalva=dragPos;
    limpaToque();
    if(!foiDrag)return;
    if(c)c._imgDragAt=Date.now();
    e.preventDefault();e.stopPropagation();
    if(e.type!=='touchend'||!alvo||!c?.ed||view.isDestroyed)return;
    const posAtual=pegaPos()??posSalva;
    if(typeof posAtual!=='number')return;
    const noAtual=view.state.doc.nodeAt(posAtual);
    if(!noAtual||noAtual.type.name!=='image')return;
    if(alvo.tipo==='pagina'){ntMoverBlocosParaPagina(c,[posAtual],alvo.destId);return}
    let posMap=posAtual;
    if(c.lazy?.size&&(alvo.tipo==='toggle'||alvo.tipo==='toggle-inicio')){
      const detN=c.ed.state.doc.nodeAt(alvo.pos);
      if(detN?.attrs?.id){
        const trExp=c.ed.state.tr;
        ntLazyTr(c,c.ed.state,trExp,{id:detN.attrs.id,raso:true});
        if(trExp.docChanged){
          c.ed.view.dispatch(trExp.setMeta('addToHistory',false).setMeta('ntRemoto',true));
          alvo.pos=trExp.mapping.map(alvo.pos);
          posMap=trExp.mapping.map(posAtual);
        }
      }
    }
    const noFinal=c.ed.state.doc.nodeAt(posMap);
    if(noFinal&&noFinal.type.name==='image')ntAplicarDrop(c,[noFinal],false,alvo,[posMap]);
  };
  wrap.addEventListener('touchend',fimToque);
  wrap.addEventListener('touchcancel',fimToque);
  return limpaToque;
}
function ntImagem(c){
  return TT.ext.Image.extend({
    parseHTML(){return [{tag:'img[src^="./img/"]'},{tag:'img[data-nt-src^="./img/"]'}]},   // imagens de fora (Word, páginas) não entram; a cópia 1.56 traz data URL + data-nt-src
    addAttributes(){return {...this.parent?.(),src:{default:null,parseHTML:el=>el.getAttribute('data-nt-src')||el.getAttribute('src')},largura:{default:null,parseHTML:el=>{const v=parseInt(el.getAttribute('data-largura'),10);return v>=10&&v<=100?v:null},renderHTML:a=>a.largura?{'data-largura':a.largura}:{}},orig:{default:null,parseHTML:el=>el.getAttribute('data-orig'),renderHTML:a=>a.orig?{'data-orig':a.orig}:{}}}},
    addNodeView(){return ({node,view,getPos})=>{
      const wrap=document.createElement('div');wrap.className='nt-img-wrap';
      const img=document.createElement('img');img.className='nt-img';img.alt='Imagem da nota';img.draggable=false;img.loading='lazy';img.decoding='async';
      wrap.appendChild(img);
      if(!ntImgT)ntImgT=setTimeout(()=>{ntImgN=0;ntImgT=0},400);
      if(++ntImgN<=6){img.loading='eager';try{img.fetchPriority='high'}catch(x){}}
      const dims=()=>{try{return JSON.parse(localStorage.getItem('bcbr_imgdim')||'{}')}catch(x){return {}}};
      let tErro=0,tPend=0;
      const ok=()=>{
        clearTimeout(tErro);clearTimeout(tPend);wrap.classList.remove('carregando','erro');wrap.style.aspectRatio='';
        const nm=wrap.dataset.img;if(!(nm&&img.naturalWidth))return;
        try{const d=dims();if(!d[nm]){d[nm]=[img.naturalWidth,img.naturalHeight];const ks=Object.keys(d);if(ks.length>400)delete d[ks[0]];localStorage.setItem('bcbr_imgdim',JSON.stringify(d))}}catch(x){}
      };
      const falha=()=>{clearTimeout(tErro);tErro=setTimeout(()=>{if(img.complete&&img.naturalWidth)return;wrap.classList.remove('carregando');wrap.classList.add('erro')},window.__ntImgErroMs||4000)};
      // 1.92.3: vigia — pedido parado (service worker/rede sem resposta nem erro) não deixa o bloco cinza para sempre: visível e ainda carregando → baixa direto (plano B do shim); falhou → aviso de erro
      const vigia=()=>{clearTimeout(tPend);tPend=setTimeout(()=>{
        if(!wrap.isConnected||!wrap.classList.contains('carregando')||(img.complete&&img.naturalWidth))return;
        const r=wrap.getBoundingClientRect(),perto=wrap.offsetParent&&r.bottom>-1500&&r.top<innerHeight+1500;
        if(!perto){vigia();return}
        const nm=wrap.dataset.img;
        (nm&&window.BCBR?.imgDireto?window.BCBR.imgDireto(nm):Promise.reject()).then(u=>{if(wrap.dataset.img===nm&&img.getAttribute('src')!==u){img.loading='eager';img.src=u}}).catch(()=>{if(wrap.classList.contains('carregando')){wrap.classList.remove('carregando');wrap.classList.add('erro')}});
      },window.__ntImgPendMs||8000)};
      // 1.86.0: enquanto carrega, bloco neutro com brilho (nunca o icone de imagem quebrada); em erro, aviso discreto com toque para tentar de novo
      const er=document.createElement('span');er.className='nt-img-erro';er.contentEditable='false';er.textContent='Imagem não carregou · tocar para tentar de novo';er.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();wrap.classList.remove('erro');wrap.classList.add('carregando');delete img.dataset.bcbrTentou;pinta(atual,true)});wrap.appendChild(er);
      img.addEventListener('load',ok);
      img.addEventListener('error',()=>{if(img.getAttribute('src'))falha()});
      const pinta=(n,again)=>{
        const nome=ntNomeImg(n.attrs.src);
        wrap.dataset.img=nome;
        const srcN=(nome&&window.BCBR?.imgPronta?.(nome))||n.attrs.src||'';
        if(again||img.getAttribute('src')!==srcN){
          clearTimeout(tErro);wrap.classList.remove('erro');
          const dm=nome&&dims()[nome];if(dm)wrap.style.aspectRatio=dm[0]+'/'+dm[1];
          wrap.classList.add('carregando');
          img.removeAttribute('src');img.src=srcN;
          if(img.complete&&img.naturalWidth)ok();else vigia();
        }
        const lado=!!n.attrs.largura&&n.attrs.largura<=50;   // 2.9.0: até 50% fica ao lado da imagem vizinha
        wrap.classList.toggle('lado',lado);
        wrap.style.width=n.attrs.largura?(lado?`calc(${n.attrs.largura}% - 6px)`:n.attrs.largura+'%'):'';
        img.style.width=n.attrs.largura?'100%':'';
        const env=!!(nome&&NT_IMG_ENVIANDO.has(nome));
        wrap.classList.toggle('enviando',env);
        const ph=wrap.querySelector('.nt-img-ph');
        if(env&&!ph){const el=document.createElement('span');el.className='nt-img-ph';el.innerHTML='<span class="nt-giro"></span>Salvando…';wrap.appendChild(el)}
        else if(!env&&ph)ph.remove();
      };
      let atual=node,limpaArrasto=null;pinta(node);
      // 2.11.0: abre o editor de recorte (aparar bordas, girar, recortar)
      const rec=document.createElement('span');rec.className='nt-img-rec';rec.contentEditable='false';rec.title='Recortar imagem';rec.innerHTML=NT_SVG.scissors;
      rec.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation()});
      rec.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const pos=typeof getPos==='function'?getPos():null;if(typeof pos==='number')ntRecorte(view,pos,img)});
      wrap.appendChild(rec);
      for(const c of ['nw','ne','sw','se']){
        const h=document.createElement('span');h.className='nt-img-h';h.dataset.c=c;h.contentEditable='false';
        h.addEventListener('pointerdown',e=>{
          if(e.pointerType==='mouse'&&e.button!==0)return;
          e.preventDefault();e.stopPropagation();
          limpaArrasto?.();
          try{h.setPointerCapture?.(e.pointerId)}catch(x){}
          const startX=e.clientX,startW=img.getBoundingClientRect().width||wrap.getBoundingClientRect().width;
          const maxW=wrap.parentElement?.clientWidth||708,sign=(c==='ne'||c==='se')?1:-1;
          let lastPct=null;
          wrap.classList.add('resizing');wrap.draggable=false;
          const move=ev=>{
            const minPx=Math.min(60,maxW*0.15);
            const newPx=Math.max(minPx,Math.min(maxW,startW+sign*(ev.clientX-startX)));
            lastPct=Math.max(10,Math.min(100,Math.round((newPx/maxW)*100)));
            const lado=lastPct<=50;wrap.classList.toggle('lado',lado);
            wrap.style.width=lado?`calc(${lastPct}% - 6px)`:lastPct+'%';img.style.width='100%';
          };
          const fim=()=>{
            limpaArrasto?.();limpaArrasto=null;
            wrap.classList.remove('resizing');wrap.draggable=!!wrap._podeDrag;
            if(lastPct===null)return;
            const pos=typeof getPos==='function'?getPos():null;
            if(typeof pos!=='number')return;
            const cur=view.state.doc.nodeAt(pos);
            if(cur&&cur.type===atual.type&&cur.attrs.largura!==lastPct){
              const tr=view.state.tr.setNodeMarkup(pos,undefined,{...cur.attrs,largura:lastPct});
              try{tr.setSelection(TT.pm.state.NodeSelection.create(tr.doc,pos))}catch(x){}
              view.dispatch(tr);
            }
          };
          const cancel=()=>{limpaArrasto?.();limpaArrasto=null;wrap.classList.remove('resizing');wrap.draggable=!!wrap._podeDrag;pinta(atual)};
          h.addEventListener('pointermove',move);h.addEventListener('pointerup',fim);h.addEventListener('pointercancel',cancel);
          window.addEventListener('pointermove',move);window.addEventListener('pointerup',fim);window.addEventListener('pointercancel',cancel);
          limpaArrasto=()=>{
            h.removeEventListener('pointermove',move);h.removeEventListener('pointerup',fim);h.removeEventListener('pointercancel',cancel);
            window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',fim);window.removeEventListener('pointercancel',cancel);
          };
        });
        wrap.appendChild(h);
      }
      const limpaImgDrag=ntImgLigarArraste(c,wrap,img,view,getPos);
      return {dom:wrap,ignoreMutation:()=>true,stopEvent:e=>!!(e.type==='dragstart'||e.type==='dragend'||(e.target instanceof Element&&e.target.closest('.nt-img-h,.nt-img-rec'))),update(n){if(n.type!==atual.type)return false;if(n.attrs.src!==atual.attrs.src||n.attrs.largura!==atual.attrs.largura)pinta(n);atual=n;return true},destroy(){limpaArrasto?.();limpaArrasto=null;limpaImgDrag?.()}};
    }},
  }).configure({inline:false,allowBase64:false});
}

// 2.11.0: imagens grandes seguidas (2+) viram uma só com ‹ n/N ›; roda do mouse ou deslizar troca como num exame; ⊞ mostra todas
const NT_CAR=()=>NT.carKey||(NT.carKey=new TT.pm.state.PluginKey('ntCarrossel'));
function ntCarGrupos(doc){
  const out=[];
  doc.descendants((n,pos)=>{
    if(!n.childCount||n.isTextblock)return;
    let run=[];const fecha=()=>{if(run.length>1)out.push(run);run=[]};
    n.forEach((f,off)=>{const p=pos+1+off;
      if(f.type.name==='image'&&!(f.attrs.largura&&f.attrs.largura<=50))run.push({pos:p,size:f.nodeSize});else fecha()});
    fecha();
  });
  return out;
}
const NT_ICO=(()=>{const v=d=>`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  return {esq:v('<path d="M15 6l-6 6 6 6"/>'),dir:v('<path d="M9 6l6 6-6 6"/>'),
    grade:v('<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>'),
    junta:v('<rect x="5" y="7" width="14" height="10" rx="2"/><path d="M8 4h8M8 20h8"/>')}})();
// 2.13.1: decodifica de antemão as imagens escondidas do mesmo carrossel (display:none adia a decodificação até a 1ª troca)
function ntCarDecodifica(view,ini){
  const run=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini);if(!run)return;
  for(const r of run){const img=view.nodeDOM(r.pos)?.querySelector?.('img');if(img&&!img.dataset.ntDec&&img.decode){img.dataset.ntDec='0';img.decode().then(()=>{img.dataset.ntDec='1'}).catch(()=>{delete img.dataset.ntDec})}}
}
function ntCarrosselExt(){
  const {Plugin}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=NT_CAR();
  // 2.13.1: troca só depois de a imagem de destino estar decodificada (a 1ª troca piscava); espera no máximo 400 ms
  const muda=(view,ini,i)=>{
    const run=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini),img=run?.[i]&&view.nodeDOM(run[i].pos)?.querySelector?.('img');
    const vai=()=>{if(view.isDestroyed)return;const r2=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini);if(r2&&i<r2.length)view.dispatch(view.state.tr.setMeta(K,{ini,i}))};
    if(!img?.decode||img.dataset.ntDec==='1')return vai();
    Promise.race([img.decode().then(()=>{img.dataset.ntDec='1'}).catch(()=>{}),new Promise(r=>setTimeout(r,400))]).then(vai);
  };
  const calcCar=(doc,idx,todas)=>{
    const d=[];
    for(const run of ntCarGrupos(doc)){
      const ini=run[0].pos,N=run.length,ab=!!todas[ini],i=Math.min(Math.max(idx[ini]||0,0),N-1);
      if(!ab)run.forEach((r,j)=>d.push(Decoration.node(r.pos,r.pos+r.size,j===i?{class:'nt-car-at','data-car':String(ini)}:{class:'nt-car-oc'})));
      const fim=run[N-1].pos+run[N-1].size;
      d.push(Decoration.widget(fim,(view)=>{
        const el=document.createElement('div');el.className='nt-car';el.contentEditable='false';
        el.innerHTML=ab?`<button type="button" class="nt-car-j" data-a="j" title="Juntar numa imagem só">${NT_ICO.junta}<span>Juntar</span></button>`
          :`<div class="nt-car-p"><button type="button" data-a="-" aria-label="Anterior">${NT_ICO.esq}</button><span>${i+1} / ${N}</span><button type="button" data-a="+" aria-label="Próxima">${NT_ICO.dir}</button></div><button type="button" class="nt-car-t" data-a="t" title="Ver todas" aria-label="Ver todas">${NT_ICO.grade}</button>`;
        el.addEventListener('mousedown',e=>e.preventDefault());
        el.addEventListener('click',e=>{const a=e.target.closest('button')?.dataset.a;if(!a)return;e.preventDefault();e.stopPropagation();
          if(a==='t'||a==='j')view.dispatch(view.state.tr.setMeta(K,{ini,todas:a==='t'}));
          else muda(view,ini,(i+(a==='+'?1:-1)+N)%N)});
        return el;
      },{side:1,key:`car${ini}-${i}-${N}-${ab}`,ignoreSelection:true,stopEvent:()=>true}));
    }
    return d.length?DecorationSet.create(doc,d):DecorationSet.empty;
  };
  return TT.Extension.create({name:'ntCarrossel',addProseMirrorPlugins(){return [new Plugin({key:K,
    state:{init:(_,st)=>({idx:{},todas:{},deco:calcCar(st.doc,{},{})}),apply(tr,v){
      const me=tr.getMeta(K);
      if(!tr.docChanged&&!me)return v;
      let {idx,todas}=v;
      if(tr.docChanged){const m=(o)=>{const r={};for(const k in o)r[tr.mapping.map(+k)]=o[k];return r};idx=m(idx);todas=m(todas)}
      if(me){if('i' in me)idx={...idx,[me.ini]:me.i};if('todas' in me)todas={...todas,[me.ini]:me.todas}}
      return {idx,todas,deco:calcCar(tr.doc,idx,todas)};
    }},
    props:{
      decorations:st=>K.getState(st).deco,
      handleDOMEvents:{
        mouseover(view,e){
          let w=e.target instanceof Element&&e.target.closest('.nt-car-at, .nt-car');
          if(w?.classList.contains('nt-car'))while(w&&!w.dataset?.car)w=w.previousElementSibling;
          if(w?.dataset?.car&&!w._ntDec){w._ntDec=1;ntCarDecodifica(view,+w.dataset.car)}
          return false},
        wheel(view,e){
          const w=e.target instanceof Element&&e.target.closest('.nt-car-at');if(!w||e.ctrlKey)return false;
          const ini=+w.dataset.car,run=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini);if(!run)return false;
          e.preventDefault();
          const ac=(w._acc||0)+(e.deltaMode?e.deltaY*40:e.deltaY);
          if(Math.abs(ac)<40){w._acc=ac;return true}
          w._acc=0;const i=K.getState(view.state).idx[ini]||0,ni=Math.min(Math.max(i+Math.sign(ac),0),run.length-1);
          if(ni!==i)muda(view,ini,ni);
          return true;
        },
        touchstart(view,e){const w=e.target instanceof Element&&e.target.closest('.nt-car-at');if(w?.dataset?.car&&!w._ntDec){w._ntDec=1;ntCarDecodifica(view,+w.dataset.car)}if(w&&e.touches.length===1)w._tx=[e.touches[0].clientX,e.touches[0].clientY];return false},
        touchend(view,e){
          const w=e.target instanceof Element&&e.target.closest('.nt-car-at');if(!w?._tx)return false;
          const t=e.changedTouches[0],dx=t.clientX-w._tx[0],dy=t.clientY-w._tx[1];w._tx=null;
          if(Math.abs(dx)<40||Math.abs(dx)<Math.abs(dy)*1.5)return false;
          const ini=+w.dataset.car,run=ntCarGrupos(view.state.doc).find(r=>r[0].pos===ini);if(!run)return false;
          const i=K.getState(view.state).idx[ini]||0;muda(view,ini,(i+(dx<0?1:-1)+run.length)%run.length);return true;
        },
      },
    }})]}});
}

// 2.11.0: editor de recorte — arrastar para marcar, cantos para ajustar, aparar bordas escuras, girar; salva como imagem nova (Ctrl+Z volta)
async function ntRecorte(view,pos,imgEl){
  let bmp;
  try{bmp=await createImageBitmap(await (await fetch(imgEl.currentSrc||imgEl.src)).blob())}catch(e){toast('Não consegui abrir esta imagem para recortar.');return}
  let fonte=document.createElement('canvas');fonte.width=bmp.width;fonte.height=bmp.height;fonte.getContext('2d').drawImage(bmp,0,0);
  const ov=document.createElement('div');ov.className='nt-recorte';
  ov.innerHTML='<div class="nt-recorte-c"><canvas></canvas><div class="nt-recorte-q"><i data-c="nw"></i><i data-c="ne"></i><i data-c="sw"></i><i data-c="se"></i></div></div>'
    +'<div class="nt-recorte-b">'+(view.state.doc.nodeAt(pos)?.attrs.orig?'<button type="button" data-a="orig" title="Volta para a imagem antes do recorte">Original</button>':'')+'<button type="button" data-a="aparar">Aparar bordas</button><button type="button" data-a="girar">Girar</button><button type="button" data-a="tudo">Imagem toda</button><button type="button" data-a="cancelar">Cancelar</button><button type="button" data-a="salvar" class="pri">Salvar</button></div>';
  document.body.appendChild(ov);
  const cv=ov.querySelector('canvas'),q=ov.querySelector('.nt-recorte-q');
  let r,esc=1;
  const desenha=()=>{
    esc=Math.min(1,(innerWidth*0.92)/fonte.width,(innerHeight*0.78)/fonte.height);
    cv.width=Math.round(fonte.width*esc);cv.height=Math.round(fonte.height*esc);
    cv.getContext('2d').drawImage(fonte,0,0,cv.width,cv.height);caixa();
  };
  const caixa=()=>Object.assign(q.style,{left:r.x*esc+'px',top:r.y*esc+'px',width:r.w*esc+'px',height:r.h*esc+'px'});
  const tudo=()=>{r={x:0,y:0,w:fonte.width,h:fonte.height}};
  tudo();desenha();
  const fecha=()=>{ov.remove();removeEventListener('keydown',tecla,true)};
  const tecla=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();fecha()}};addEventListener('keydown',tecla,true);
  let arr=null;
  ov.querySelector('.nt-recorte-c').addEventListener('pointerdown',e=>{
    e.preventDefault();const b=cv.getBoundingClientRect(),px=(e.clientX-b.left)/esc,py=(e.clientY-b.top)/esc;
    const c=e.target.dataset?.c;
    arr={modo:c||(e.target===q&&!(r.w>=fonte.width-1&&r.h>=fonte.height-1)?'mover':'novo'),px,py,r0:{...r}};
    if(arr.modo==='novo')r={x:px,y:py,w:1,h:1};
    e.target.setPointerCapture?.(e.pointerId);
  });
  ov.addEventListener('pointermove',e=>{
    if(!arr)return;const b=cv.getBoundingClientRect(),W=fonte.width,H=fonte.height;
    const px=Math.min(Math.max((e.clientX-b.left)/esc,0),W),py=Math.min(Math.max((e.clientY-b.top)/esc,0),H),o=arr.r0;
    if(arr.modo==='mover'){r.x=Math.min(Math.max(o.x+px-arr.px,0),W-o.w);r.y=Math.min(Math.max(o.y+py-arr.py,0),H-o.h)}
    else{let x1=o.x,y1=o.y,x2=o.x+o.w,y2=o.y+o.h;
      if(arr.modo==='novo'){x1=arr.px;y1=arr.py;x2=px;y2=py}
      else{if(arr.modo.includes('w'))x1=px;if(arr.modo.includes('e'))x2=px;if(arr.modo.includes('n'))y1=py;if(arr.modo.includes('s'))y2=py}
      r={x:Math.min(x1,x2),y:Math.min(y1,y2),w:Math.max(Math.abs(x2-x1),8),h:Math.max(Math.abs(y2-y1),8)}}
    caixa();
  });
  ov.addEventListener('pointerup',()=>{arr=null});
  ov.querySelector('.nt-recorte-b').addEventListener('click',async e=>{
    const a=e.target.closest('button')?.dataset.a;if(!a)return;
    if(a==='cancelar')return fecha();
    if(a==='tudo'){tudo();caixa()}
    if(a==='orig'){const o=ntNomeImg(view.state.doc.nodeAt(pos)?.attrs.orig),u=(o&&window.BCBR?.imgPronta?.(o))||view.state.doc.nodeAt(pos)?.attrs.orig;
      try{const b=await createImageBitmap(await (await fetch(u)).blob());fonte=document.createElement('canvas');fonte.width=b.width;fonte.height=b.height;fonte.getContext('2d').drawImage(b,0,0);tudo();desenha()}catch(x){toast('Não consegui abrir a imagem original.')}}
    if(a==='aparar'){r=ntBordasUteis(fonte);caixa()}
    if(a==='girar'){const g=document.createElement('canvas');g.width=fonte.height;g.height=fonte.width;const x=g.getContext('2d');x.translate(g.width,0);x.rotate(Math.PI/2);x.drawImage(fonte,0,0);fonte=g;tudo();desenha()}
    if(a==='salvar'){
      const o=document.createElement('canvas');o.width=Math.round(r.w);o.height=Math.round(r.h);
      o.getContext('2d').drawImage(fonte,r.x,r.y,r.w,r.h,0,0,o.width,o.height);
      const blob=await new Promise(res=>o.toBlob(res,'image/jpeg',0.95));fecha();
      if(blob)ntTrocaImagem(view,pos,blob);
    }
  });
}
// 2.12.0: retângulo rente ao conteúdo (crânio etc.): limiar adaptado ao brilho da imagem, junta buracos pequenos,
// descarta faixas pequenas só quando coladas à borda (texto, régua) e deixa 1% de folga. Mesmo algoritmo do apara() do tema.py.
function ntFaixaUtil(v,n){
  const r=[];let ini=-1;v.forEach((x,i)=>{if(x>0.03&&ini<0)ini=i;if(x<=0.03&&ini>=0){r.push([ini,i]);ini=-1}});if(ini>=0)r.push([ini,n]);
  if(!r.length)return null;const gap=Math.max(2,Math.round(n*0.03)),m=[r[0]];
  for(const [a,b] of r.slice(1)){if(a-m[m.length-1][1]<=gap)m[m.length-1][1]=b;else m.push([a,b])}
  const big=Math.max(...m.map(([a,b])=>b-a)),bd=n*0.12,k=m.filter(([a,b])=>b-a>=0.25*big||(a>bd&&b<n-bd));
  return [k[0][0],k[k.length-1][1]];
}
function ntBordasUteis(cv){
  const W=cv.width,H=cv.height,k=Math.min(1,400/Math.max(W,H)),w=Math.max(1,Math.round(W*k)),h=Math.max(1,Math.round(H*k));
  const t=document.createElement('canvas');t.width=w;t.height=h;const x=t.getContext('2d');x.drawImage(cv,0,0,w,h);
  const d=x.getImageData(0,0,w,h).data,L=new Uint8Array(w*h),hist=new Array(256).fill(0);
  for(let i=0;i<w*h;i++){const v=Math.round(d[i*4]*0.3+d[i*4+1]*0.59+d[i*4+2]*0.11);L[i]=v;hist[v]++}
  let p=255;for(let ac=0;p>0;p--){ac+=hist[p];if(ac>=w*h*0.01)break}
  const lim=Math.max(8,Math.min(24,Math.round(p*0.12)));
  const lin=(x1,x2)=>{const v=[];for(let y=0;y<h;y++){let n=0;for(let xx=x1;xx<x2;xx++)if(L[y*w+xx]>lim)n++;v.push(n/Math.max(1,x2-x1))}return v};
  const col=(y1,y2)=>{const v=[];for(let xx=0;xx<w;xx++){let n=0;for(let y=y1;y<y2;y++)if(L[y*w+xx]>lim)n++;v.push(n/Math.max(1,y2-y1))}return v};
  const tudo={x:0,y:0,w:W,h:H};
  let fy=ntFaixaUtil(lin(0,w),h);if(!fy)return tudo;
  let fx=ntFaixaUtil(col(fy[0],fy[1]),w);if(!fx)return tudo;
  fy=ntFaixaUtil(lin(fx[0],fx[1]),h)||fy;
  const m=Math.max(1,Math.round(Math.max(w,h)*0.01));
  const x1=Math.max(0,fx[0]-m),y1=Math.max(0,fy[0]-m),x2=Math.min(w,fx[1]+m),y2=Math.min(h,fy[1]+m);
  return {x:x1/k,y:y1/k,w:(x2-x1)/k,h:(y2-y1)/k};
}
async function ntTrocaImagem(view,pos,blob){
  const nome='nota-'+smId()+'.jpg';
  await ntImgSalvaCache(nome,blob);ntImgMarcaEnvio(nome,true);
  const cur=view.state.doc.nodeAt(pos);if(cur?.type.name!=='image'){ntImgMarcaEnvio(nome,false);return}
  view.dispatch(view.state.tr.setNodeMarkup(pos,undefined,{...cur.attrs,src:'./img/'+nome,orig:cur.attrs.orig||cur.attrs.src}));
  try{
    const nf=await ntImgEnvia(blob,nome);
    if(nf&&nf!==nome){const tr=view.state.tr;let t=false;view.state.doc.descendants((n,np)=>{if(n.type.name==='image'&&n.attrs.src==='./img/'+nome){tr.setNodeMarkup(np,undefined,{...n.attrs,src:'./img/'+nf});t=true}});if(t)view.dispatch(tr)}
    ntImgPendMarca(nome,false);ntImgMarcaEnvio(nome,false);
  }catch(e){ntImgMarcaEnvio(nome,false);if(e?.chave){toast('A chave do GitHub foi recusada (401).');return}ntImgPendMarca(nome,true);toast('Imagem salva neste aparelho; será enviada assim que conectar.')}
}

function ntDestaque(){
  return TT.Node.create({name:'callout',group:'block',content:'block+',defining:true,
    addAttributes(){return {icone:{default:'💡',parseHTML:el=>el.getAttribute('data-icone')||'💡',renderHTML:a=>({'data-icone':a.icone})}}},
    parseHTML(){return [{tag:'div[data-type="callout"]',contentElement:'.nt-callout-c'}]},
    renderHTML({node,HTMLAttributes}){return ['div',TT.mergeAttributes(HTMLAttributes,{'data-type':'callout',class:'nt-callout'}),['span',{class:'nt-callout-i',contenteditable:'false'},node.attrs.icone],['div',{class:'nt-callout-c'},0]]},
  });
}
// Toggle: aberto/fechado fica no DOM (classe is-open) e no aparelho; nunca no documento.
function ntToggle(c){
  return TT.ext.Details.extend({
    addNodeView(){return ({node})=>{
      const dom=document.createElement('div');dom.setAttribute('data-type','details');
      const tg=document.createElement('button');tg.type='button';tg.className='nt-seta';tg.contentEditable='false';tg.tabIndex=-1;tg.setAttribute('aria-label','Abrir ou fechar o toggle');tg.innerHTML=NT_SETA_SVG;
      const conteudo=document.createElement('div');conteudo.className='nt-tgl-c';dom.append(tg,conteudo);
      let id=node.attrs.id,padrao=ntEhToggleImg(node)&&!ntFechaImgPg(c);
      const poe=()=>{if(id)dom.dataset.id=id;if(padrao)dom.dataset.imgTgl='1';else delete dom.dataset.imgTgl;ntPoeAberto(dom,ntAberto(id,padrao),true)};poe();
      let toq=null,ultToq=0;
      const alterna=()=>{const a=!dom.classList.contains('is-open');ntAbreFixo(dom,a);ntAbertoSalva(id,a,padrao)};
      tg.addEventListener('mousedown',e=>{e.preventDefault();e.stopPropagation()});   // não rouba o foco do editor (teclado do celular não aparece)
      tg.addEventListener('touchstart',e=>{if(e.touches.length>1){toq=null;return}const t=e.changedTouches?.[0];if(!t)return;toq={x:t.clientX,y:t.clientY,mov:false,focado:!!document.activeElement?.closest?.('.ProseMirror')}},{passive:true});
      tg.addEventListener('touchmove',e=>{if(!toq)return;if(e.touches.length>1){toq=null;return}const t=e.changedTouches?.[0];if(t&&Math.hypot(t.clientX-toq.x,t.clientY-toq.y)>8)toq.mov=true},{passive:true});
      tg.addEventListener('touchcancel',()=>{toq=null});
      tg.addEventListener('touchend',e=>{
        if(!toq)return;const cur=toq;toq=null;if(cur.mov)return;
        e.preventDefault();e.stopPropagation();ultToq=Date.now();alterna();
        if(!cur.focado&&document.activeElement?.closest?.('.ProseMirror'))document.activeElement.blur();
      });
      tg.addEventListener('click',()=>{if(Date.now()-ultToq<450)return;alterna()});
      return {dom,contentDOM:conteudo,
        stopEvent:e=>!!(e.target instanceof Element&&e.target.closest('.nt-seta')),
        ignoreMutation:m=>m.type==='selection'?false:tg.contains(m.target)||!dom.contains(m.target)||dom===m.target,
        update(n){if(n.type!==node.type)return false;padrao=ntEhToggleImg(n)&&!ntFechaImgPg(c);if(padrao)dom.dataset.imgTgl='1';else delete dom.dataset.imgTgl;if(n.attrs.id!==id){id=n.attrs.id;poe()}return true}};
    }},
  });
}
// Identificação: todo bloco de TOPO e todo toggle (em qualquer nível) tem `id`; repetido (cópia/divisão) ganha id novo.
const NT_COM_ID=['paragraph','heading','details','bulletList','orderedList','taskList','blockquote','callout','table','image','horizontalRule','paginaLink'];
function ntIds(){
  const {Plugin,PluginKey}=TT.pm.state;
  return TT.Extension.create({name:'idBloco',
    addGlobalAttributes(){return [{types:NT_COM_ID,attributes:{id:{default:null,parseHTML:el=>el.getAttribute('data-id'),renderHTML:a=>a.id?{'data-id':a.id}:{}}}}]},
    addProseMirrorPlugins(){return [new Plugin({key:new PluginKey('idBloco'),appendTransaction(trs,antes,depois){
      if(!trs.some(t=>t.docChanged)||ntSoTextoEmBloco(trs))return null;
      const vistos=new Set(),tr=depois.tr;let mudou=false;
      depois.doc.descendants((n,pos,pai)=>{
        if(!NT_COM_ID.includes(n.type.name))return !n.isTextblock&&n.type.name!=='table';
        const precisa=pai===depois.doc||n.type.name==='details';let id=n.attrs.id;
        if(id&&vistos.has(id))id=null;
        if(!id&&precisa){id=ntNovoId();tr.setNodeMarkup(pos,undefined,{...n.attrs,id});mudou=true}
        if(id)vistos.add(id);
        if(n.isTextblock||n.type.name==='table')return false;
      });
      return mudou?tr.setMeta('addToHistory',false):null}})]},
  });
}

// 1.57: recuo de bloco (Tab/Shift+Tab). `indent` (1, 2…; ausente = 0) em qualquer bloco de topo/toggle/destaque/citação: o bloco recuado é "filho" do anterior
// menos recuado (como no Notion), sem mudar o schema nem o formato salvo ({id,atualizado,conteudo}; conteudo.attrs.indent). Máx. 1 nível abaixo do anterior;
// o plugin normaliza (1º do pai sem recuo; colar/mover/apagar nunca deixam salto). A aparência é uma decoração (classe nt-rec + --rec), válida p/ nodeviews.
// 2.13.5: toggle vazio (só um parágrafo vazio dentro) ganha a classe nt-tgl-vazio: seta mais clara, como no Notion. Toggle guardado para montar depois (lazy) não conta como vazio.
function ntTglVazioExt(c){
  const {Plugin,PluginKey}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=new PluginKey('tglVazio');
  const calc=doc=>{const d=[];doc.descendants((n,pos)=>{if(n.type.name!=='details')return !n.isTextblock;
    const cont=n.childCount===2?n.lastChild:null,vazio=!!cont&&cont.childCount===1&&cont.firstChild.type.name==='paragraph'&&!cont.firstChild.content.size&&!c?.lazy?.has(n.attrs.id);
    if(vazio)d.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-tgl-vazio'}));return true});return DecorationSet.create(doc,d)};
  const tocaDetVazio=tr=>{
    if(!ntSoTextoEmBloco([tr]))return true;
    for(let i=0;i<tr.steps.length;i++){
      const s=tr.steps[i],d0=tr.docs?.[i];if(!d0)return true;
      try{
        const $a=d0.resolve(s.from);
        if($a.depth>=2&&$a.node($a.depth-1).type.name==='detailsContent'&&$a.node($a.depth-1).childCount===1&&$a.parent.type.name==='paragraph'){
          const tamAntes=$a.parent.content.size,tamDepois=tamAntes-(s.to-s.from)+s.slice.content.size;
          if((tamAntes===0)!==(tamDepois===0))return true;
        }
      }catch(e){return true}
    }
    return false;
  };
  return TT.Extension.create({name:'tglVazio',addProseMirrorPlugins(){return [new Plugin({key:K,
    state:{init:(_,st)=>calc(st.doc),apply:(tr,old)=>!tr.docChanged?old:tocaDetVazio(tr)?calc(tr.doc):old.map(tr.mapping,tr.doc)},
    props:{decorations:st=>K.getState(st)}})]}});
}
function ntLinkPgCartaoExt(){
  const {Plugin,PluginKey}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=new PluginKey('linkPgCartao');
  const ehPg=n=>{
    if(n.type.name!=='paragraph'||!n.content.size)return false;
    let ok=true,tem=false;
    n.forEach(f=>{if(!f.isText||!f.marks.some(m=>m.type.name==='link'&&/\?pagina=/.test(String(m.attrs?.href||''))))ok=false;else if(f.text.trim())tem=true});
    return ok&&tem;
  };
  const calc=doc=>{
    const d=[];doc.descendants((n,pos)=>{if(ehPg(n)){d.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-p-link'}));return false}});
    return d.length?DecorationSet.create(doc,d):DecorationSet.empty;
  };
  const tocaLinkPg=tr=>{
    if(!ntSoTextoEmBloco([tr]))return true;
    for(let i=0;i<tr.steps.length;i++){
      const s=tr.steps[i],d0=tr.docs?.[i];if(!d0)return true;
      try{
        const $a=d0.resolve(s.from);
        if($a.parent.type.name==='paragraph'){
          if(ehPg($a.parent))return true;
          let temLink=false;
          s.slice.content.forEach(n=>{if(n.marks?.some(m=>m.type.name==='link'&&/\?pagina=/.test(String(m.attrs?.href||''))))temLink=true});
          if(temLink||/\?pagina=/.test(s.slice.content.textBetween(0,s.slice.content.size,'')))return true;
          const nb=tr.doc.resolve(tr.mapping.slice(i).map(s.from,-1)).parent;
          if(ehPg(nb))return true;
        }
      }catch(e){return true}
    }
    return false;
  };
  return TT.Extension.create({name:'linkPgCartao',addProseMirrorPlugins(){return [new Plugin({key:K,state:{init:(_,s)=>calc(s.doc),apply(tr,set,_,s){return !tr.docChanged?set:tocaLinkPg(tr)?calc(s.doc):set.map(tr.mapping,tr.doc)}},props:{decorations(s){return K.getState(s)}}})]}});
}
function ntRecuoExt(){
  return TT.Extension.create({name:'recuoBloco',
    addGlobalAttributes(){return [{types:NT_COM_ID,attributes:{indent:{default:null,keepOnSplit:true,parseHTML:el=>{const n=parseInt(el.getAttribute('data-indent'),10);return n>0?Math.min(n,8):null},renderHTML:a=>a.indent?{'data-indent':a.indent}:{}}}}]},
    addProseMirrorPlugins(){
      const {Plugin,PluginKey}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=new PluginKey('recuoDeco');
      const calc=doc=>{
        const d=[];doc.descendants((n,pos,pai)=>{
          if(n.isText||n.isTextblock||n.type.name==='table'){if(n.attrs?.indent>0&&pai&&NT_PAIS.has(pai.type.name))d.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-rec',style:'--rec:'+n.attrs.indent}));return false}
          if(n.attrs?.indent>0&&pai&&NT_PAIS.has(pai.type.name))d.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-rec',style:'--rec:'+n.attrs.indent}));
        });
        return d.length?DecorationSet.create(doc,d):DecorationSet.empty;
      };
      return [new Plugin({key:K,state:{init:(_,s)=>calc(s.doc),apply(tr,set,_,s){return !tr.docChanged?set:ntSoTextoEmBloco([tr])?set.map(tr.mapping,tr.doc):calc(s.doc)}},props:{decorations(s){return K.getState(s)}}}),
      new Plugin({key:new PluginKey('recuoNorm'),appendTransaction(trs,antes,depois){
        if(!trs.some(t=>t.docChanged)||ntSoTextoEmBloco(trs))return null;
        const tr=depois.tr;let mudou=false;
        const norm=(pai,ini)=>{
          let ant=-1;
          pai.forEach((n,off,i)=>{
            const x=n.attrs?.indent||0,ok=Math.min(x,i?ant+1:0);ant=ok;
            if(ok!==x){tr.setNodeMarkup(ini+off,undefined,{...n.attrs,indent:ok||null});mudou=true}
          });
        };
        norm(depois.doc,0);
        depois.doc.descendants((pai,pp)=>{if(pai.isTextblock||pai.type.name==='table')return false;if(NT_PAIS.has(pai.type.name))norm(pai,pp+1)});
        return mudou?tr.setMeta('addToHistory',false):null}})];
    },
  });
}

// "> " no começo da linha vira toggle (citação fica no menu "/")
// 1.53: "> " na linha que já tem texto (ou vazia) vira toggle com o texto como título, como no Notion. No 1º parágrafo de um item de lista (onde um
// toggle não cabe) o item inteiro vira o toggle e o que havia dentro dele (lista aninhada etc.) vira o conteúdo; a lista se divide em volta dele.
function ntLinhaViraToggle({tr,dispatch,state}){
  const $=tr.selection.$from,tb=$.parent,N=state.schema.nodes,d=$.depth,pai=$.node(d-1);
  if(!tb.isTextblock||!['paragraph','heading'].includes(tb.type.name))return false;
  const noItem=ntEhItem(pai)&&$.index(d-1)===0;
  if(!noItem&&!pai.canReplaceWith($.index(d-1),$.index(d-1)+1,N.details))return false;
  if(!dispatch)return true;
  const id=tb.attrs.id||null,indent=!noItem?(tb.attrs?.indent||null):($.node(d-2).attrs?.indent||null),filhos=noItem?pai.content.cut(tb.nodeSize):null,resto=filhos&&filhos.childCount?filhos:N.paragraph.create(),
    det=N.details.create({id,...(indent?{indent}:{})},[N.detailsSummary.create(null,tb.content),N.detailsContent.create(null,resto)]);
  ntAbertoSalva(id,false);let pos=$.before();
  if(!noItem)tr.replaceWith(pos,pos+tb.nodeSize,det);
  else{
    const lista=$.node(d-2),listaPos=$.before(d-2),antes=lista.content.cut(0,$.before(d-1)-$.start(d-2)),depois=lista.content.cut($.after(d-1)-$.start(d-2)),partes=[];
    if(antes.childCount)partes.push(lista.copy(antes));
    pos=listaPos+(partes[0]?.nodeSize||0);partes.push(det);
    if(depois.childCount)partes.push(lista.type.create(antes.childCount?{...lista.attrs,id:null}:lista.attrs,depois));
    tr.replaceWith(listaPos,listaPos+lista.nodeSize,partes);
  }
  tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,pos+2+$.parentOffset));return true;
}
function ntToggleViraLista({tr,dispatch,state},ctx){
  const $=tr.selection.$from,sum=$.parent,N=state.schema.nodes;
  if(sum.type.name!=='detailsSummary')return false;
  const d=$.depth-1,det=$.node(d),pai=$.node(d-1),idx=$.index(d-1);
  if(!pai.canReplaceWith(idx,idx+1,N.bulletList))return false;
  if(!dispatch)return true;
  const c=ctx||[NT,NP].find(x=>x?.ed?.state===state);
  let cont=det.lastChild;
  if(c?.lazy?.has(det.attrs?.id)&&ntLazyEhToque(cont)){
    const js=c.lazy.get(det.attrs.id);c.lazy.delete(det.attrs.id);
    cont=N.detailsContent.create(null,js.map(j=>state.schema.nodeFromJSON(j)));
  }
  const ini=$.before(d),itemFilhos=[N.paragraph.create(null,sum.content)],extras=[];
  const vazio=cont.childCount===1&&cont.firstChild.type.name==='paragraph'&&!cont.firstChild.content.size;
  if(!vazio)cont.forEach(n=>{
    if(['paragraph','bulletList','orderedList','taskList','blockquote'].includes(n.type.name))itemFilhos.push(n);else extras.push(n);
  });
  const lista=N.bulletList.create(det.attrs?.indent?{indent:det.attrs.indent}:null,[N.listItem.create(null,itemFilhos)]);
  tr.replaceWith(ini,ini+det.nodeSize,[lista,...extras]);
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,ini+3+$.parentOffset))}catch(e){}
  return true;
}
function ntRegraToggle(c){
  return TT.Extension.create({name:'regraToggle',addInputRules(){return [
    new TT.InputRule({find:/^\s*>\s$/,handler:({range,chain})=>{chain().deleteRange(range).command(ntLinhaViraToggle).run()}}),
    new TT.InputRule({find:/^\s*-\s$/,handler:({state,range,chain})=>{
      const $=state.selection.$from;if($.parent.type.name!=='detailsSummary')return null;
      chain().deleteRange(range).command(a=>ntToggleViraLista(a,c)).run();
    }})
  ]}});
}
function ntAtalhos(c){
  return TT.Extension.create({name:'atalhosNotas',priority:1000,addKeyboardShortcuts(){return {
    'Mod-Shift-h':()=>{const u=ntCorPadrao()||{tipo:'fundo',cor:'amarelo'};ntAplicaCor(this.editor,u.tipo,u.cor);return true},
    'Mod-k':()=>{ntLink(c);return true},
    'Mod-a':()=>{   // dentro de um toggle: primeiro seleciona só esse bloco; repetir seleciona a página inteira
      const s=this.editor.state.selection;if(s.node)return false;
      for(let d=s.$from.depth;d>0;d--)if(s.$from.node(d).type.name==='details')return this.editor.commands.setNodeSelection(s.$from.before(d));
      return false;
    },
    'Backspace':()=>ntToggleParaParagrafo(this.editor,true)||ntBackspaceNoToggle(this.editor),
    'Delete':()=>ntToggleParaParagrafo(this.editor,false),
    'Enter':()=>ntDivideToggle(this.editor),
    'ArrowDown':()=>ntSetaBaixo(this.editor),
    'Mod-Alt-t':()=>ntTodosNo(c),'Mod-Enter':()=>ntToggleCursor(c),
    'Tab':()=>ntTab(this.editor,false),'Shift-Tab':()=>ntTab(this.editor,true)}}});
}
function ntToggleParaParagrafo(ed,comTexto=false){
  let {state,view}=ed,s=state.selection,$=s.$from;
  if(!s.empty||$.parent.type.name!=='detailsSummary'||$.parentOffset!==0)return false;
  if(!comTexto&&$.parent.content.size)return false;
  let det=$.node($.depth-1);
  const c=ntCtxDeEd(ed);
  if(ntGaranteToggleMontado(c,ed,det)){
    state=ed.state;s=state.selection;$=s.$from;
    if($.parent.type.name!=='detailsSummary')return false;
    det=$.node($.depth-1);
  }
  const ini=$.before($.depth-1),cont=det.lastChild,N=state.schema.nodes;
  let vazio=true;cont.forEach(n=>{if(n.type.name!=='paragraph'||n.content.size)vazio=false});
  const attrs=det.attrs.indent?{indent:det.attrs.indent}:null;
  const tr=state.tr,nos=[N.paragraph.create(attrs,$.parent.content)];
  if(!vazio)cont.forEach(n=>nos.push(n));
  tr.replaceWith(ini,ini+det.nodeSize,nos);
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,ini+1))}catch(e){}
  view.dispatch(tr.scrollIntoView());return true;
}
function ntBackspaceNoToggle(ed){
  const {state,view}=ed,s=state.selection,$=s.$from;
  if(!s.empty||$.parentOffset!==0||$.depth<2||$.parent.type.name!=='paragraph')return false;
  const cont=$.node($.depth-1);
  if(cont.type.name!=='detailsContent'||$.index($.depth-1)!==0)return false;
  const det=$.node($.depth-2),detIni=$.before($.depth-2),sumFim=detIni+det.firstChild.nodeSize;
  const p=$.parent,pIni=$.before(),pFim=$.after(),tr=state.tr;
  if(p.content.size){
    if(cont.childCount>1)tr.delete(pIni,pFim);
    else tr.replaceWith(pIni,pFim,state.schema.nodes.paragraph.create());
    tr.insert(sumFim,p.content);
  }else if(cont.childCount>1){
    tr.delete(pIni,pFim);
  }
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,sumFim))}catch(e){}
  view.dispatch(tr.scrollIntoView());return true;
}
function ntDivideToggle(ed){
  if(document.querySelector('.nt-slash'))return false;
  const {state,view}=ed,s=state.selection,$=s.$from;
  if($.parent.type.name!=='detailsSummary'||!$.sameParent(s.$to))return false;
  if(s.empty&&$.parentOffset===$.parent.content.size){
    // 1.74 / 1.92.5: Enter no FIM do título do toggle vai para a 1ª linha dentro (se aberto) ou 1ª linha fora na mesma coluna (se fechado); título vazio num toggle vazio sai para parágrafo.
    const det=$.node($.depth-1),cont=det.lastChild,N=state.schema.nodes,ini=$.before($.depth-1);
    const vazio=cont.childCount===1&&cont.firstChild.type.name==='paragraph'&&!cont.firstChild.content.size;
    const tr=state.tr,fim=ini+det.nodeSize;
    const attrs=det.attrs.indent?{indent:det.attrs.indent}:null;
    if(vazio&&!$.parent.content.size){
      if($.node($.depth-2).canReplaceWith($.index($.depth-2),$.index($.depth-2)+1,N.paragraph)){tr.replaceWith(ini,fim,N.paragraph.create(attrs));tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,ini+1));view.dispatch(tr.scrollIntoView());return true}
      return false;
    }
    const dom=view.nodeDOM(ini),aberto=dom instanceof Element&&dom.classList.contains('is-open');
    if(!aberto||vazio){   // 2.9.0 (estilo Notion): fechado ou sem nada dentro, a linha de baixo também começa como toggle
      const novo=N.details.create({...det.attrs,id:null},[N.detailsSummary.create(),N.detailsContent.create(null,[N.paragraph.create()])]);
      tr.insert(fim,novo);
      try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,fim+2))}catch(x){}
      view.dispatch(tr.scrollIntoView());return true;
    }
    if(aberto){
      const contIni=ini+1+det.firstChild.nodeSize+1;
      if(!vazio)tr.insert(contIni,N.paragraph.create());
      try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,contIni+1))}catch(x){}
      view.dispatch(tr.scrollIntoView());return true;
    }
    tr.insert(fim,N.paragraph.create(attrs));
    try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,fim+1))}catch(x){}
    view.dispatch(tr.scrollIntoView());return true;
  }
  const tr=state.tr;
  if(!s.empty)tr.delete(s.from,s.to);
  const pos=tr.selection.from,$p=tr.doc.resolve(pos),sum=$p.parent,det=$p.node($p.depth-1);
  if(sum.type.name!=='detailsSummary'||det.type.name!=='details')return false;
  const depois=sum.content.cut($p.parentOffset),sumFim=$p.end(),detFim=$p.after($p.depth-1),N=state.schema.nodes,passos=tr.steps.length;
  if(pos<sumFim)tr.delete(pos,sumFim);
  const ins=tr.mapping.slice(passos).map(detFim),novo=N.details.create({...det.attrs,id:null},[N.detailsSummary.create(null,depois),N.detailsContent.create(null,[N.paragraph.create()])]);
  tr.insert(ins,novo);
  try{tr.setSelection(TT.pm.state.TextSelection.create(tr.doc,ins+2))}catch(e){}
  view.dispatch(tr.scrollIntoView());return true;
}
function ntSetaBaixo(ed){
  if(document.querySelector('.nt-slash')||document.activeElement?.closest?.('.nt-busca'))return false;
  const {state,view}=ed,s=state.selection,{$from}=s,doc=state.doc;
  let emTab=false;for(let d=$from.depth;d>0;d--)if($from.node(d).type.name==='table'){emTab=true;break}
  if(!s.empty||s.node||emTab)return false;
  if(!view.endOfTextblock('down')){
    if($from.parent.type.name==='detailsSummary'){
      try{
        const r=view.coordsAtPos(s.from),ini=$from.start(),fim=$from.end();
        const hit=view.posAtCoords({left:r.left,top:r.bottom+4});
        if(hit&&hit.pos>s.from&&hit.pos>=ini&&hit.pos<=fim){
          view.dispatch(state.tr.setSelection(TT.pm.state.TextSelection.create(doc,hit.pos)).scrollIntoView());
          return true;
        }
      }catch(x){}
    }
    return false;
  }
  let depois=$from.after();
  if($from.parent.type.name==='detailsSummary'){
    const dDet=$from.depth-1,detPos=$from.before(dDet);
    if(!view.nodeDOM(detPos)?.classList?.contains('is-open'))depois=$from.after(dDet);
  }
  let destPos=null;
  const achaProx=(pai,ini)=>{
    for(let i=0;i<pai.childCount&&destPos==null;i++){
      const ch=pai.child(i),pos=ini,fim=pos+ch.nodeSize;
      ini=fim;
      if(fim<=depois)continue;
      if(ch.type.name==='details'){
        if(ch.childCount>=1){
          const sumPos=pos+1;
          if(sumPos>=depois){destPos=sumPos;return}
        }
        if(destPos==null&&ch.childCount>=2&&view.nodeDOM(pos)?.classList?.contains('is-open'))achaProx(ch.lastChild,pos+1+ch.firstChild.nodeSize+1);
        continue;
      }
      if(ch.isTextblock){if(pos>=depois)destPos=pos;return}
      if(!ch.isAtom&&ch.content.size)achaProx(ch,pos+1);
    }
  };
  achaProx(doc,0);
  if(destPos==null)return false;
  const destNode=doc.nodeAt(destPos);if(!destNode)return false;
  const inicio=destPos+1,fim=destPos+destNode.nodeSize-1;
  let alvo=inicio;
  try{
    const curX=view.coordsAtPos(s.from).left,r0=view.coordsAtPos(inicio);
    const hit=view.posAtCoords({left:curX,top:r0.top+2});
    if(hit&&hit.pos>=inicio&&hit.pos<=fim&&view.coordsAtPos(hit.pos).top<=r0.bottom+2)alvo=hit.pos;
  }catch(x){}
  view.dispatch(state.tr.setSelection(TT.pm.state.TextSelection.create(doc,alvo)).scrollIntoView());
  return true;
}
// Link (Ctrl+K ou botão da barra): campo ao lado do botão (prompt() não existe no WebView do APK).
function ntLink(c){
  const ed=c.ed,{from,to,empty}=ed.state.selection;
  if(empty&&!ed.isActive('link')){toast('Selecione o texto que vai virar link.');return}
  c.linkSel={from,to};
  const pop=c.barra.querySelector('.nt-link'),i=pop.querySelector('.nt-link-in');i.value=ed.getAttributes('link').href||'';
  c.barra.querySelector('.nt-paleta').hidden=true;
  ntPopPos(pop,c.barra.querySelector('[data-m="link"]')||c.barra.querySelector('[data-m="cor"]'));i.focus();i.select();
}
function ntLinkAplica(c,url){
  const u=String(url||'').trim();c.barra.querySelector('.nt-link').hidden=true;
  const ch=c.ed.chain().focus().setTextSelection(c.linkSel).extendMarkRange('link');
  if(!u||u==='https://')ch.unsetLink().run();else ch.setLink({href:/^[a-z][a-z0-9+.-]*:/i.test(u)?u:'https://'+u}).run();
}
function ntLinkCancela(c){c.barra.querySelector('.nt-link').hidden=true;c.ed.chain().focus().setTextSelection(c.linkSel).run()}
// Janelinha (link, cores) fixa na tela, logo abaixo do botão: a barra rola na horizontal no celular e cortaria uma janelinha absoluta.
function ntPopPos(pop,bt){
  pop.hidden=false;const r=bt.getBoundingClientRect();
  pop.style.top=Math.max(8,Math.min(r.bottom+6,innerHeight-pop.offsetHeight-8))+'px';
  pop.style.left=Math.max(8,Math.min(r.left,innerWidth-pop.offsetWidth-8))+'px';
}

// ----- Menu "/" -----
const NT_SLASH=[
  ['Título 1','Título grande','h1 titulo 1 #',ed=>ed.setNode('heading',{level:1})],
  ['Título 2','Título médio','h2 titulo 2 ##',ed=>ed.setNode('heading',{level:2})],
  ['Título 3','Título pequeno','h3 titulo 3 ###',ed=>ed.setNode('heading',{level:3})],
  ['Texto','Parágrafo simples','texto paragrafo',ed=>ed.setParagraph()],
  ['Toggle','Bloco que abre e fecha','toggle >',ed=>ed.command(a=>ntLinhaViraToggle(a))],
  ['Lista','Lista com bolinhas','lista bolinhas -',ed=>ed.toggleBulletList()],
  ['Lista numerada','1, 2, 3…','lista numerada 1.',ed=>ed.toggleOrderedList()],
  ['Checklist','Lista de tarefas','checklist tarefas []',ed=>ed.toggleTaskList()],
  ['Citação','Trecho em destaque lateral','citacao quote',ed=>ed.toggleBlockquote()],
  ['Destaque','Caixa com ícone e fundo','destaque callout aviso',ed=>ed.wrapIn('callout')],
  ['Divisória','Linha horizontal','divisoria linha ---',ed=>ed.setHorizontalRule()],
  ['Tabela','Tabela 3×3 com linha de cabeçalho','tabela table grade colunas linhas',ed=>ed.insertTable({rows:3,cols:3,withHeaderRow:true})],
  ['Imagem','Enviar uma imagem','imagem foto',null],
  ['Página','Inserir atalho para uma página','pagina page subpagina link atalho',null],
  ['Página nova','Criar subpágina dentro desta página','pagina nova criar subpagina nova pagina',null],
  ['Frase','Inserir uma frase-padrão salva','frase laudo modelo padrao',null],
  ['Importar do Notion','Escolher exportação HTML (.zip ou .html)','importar notion zip html',null],
];
const ntSemAcento=s=>String(s).normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
// Menu flutuante de sugestões ("/" blocos, "@" lembretes). itens(query) -> [[título, subtítulo, ...]]; comando(editor,range,item).
function ntSugestao(c,{nome,char,itens,comando,allow,allowSpaces=false,semVazio=false}){
  return TT.Extension.create({name:nome,addProseMirrorPlugins(){
    let menu=null,lista=[],sel=0,props=null;
    const pinta=()=>{
      if((semVazio||(allowSpaces&&props?.query?.includes(' ')))&&!lista.length){menu.hidden=true;return}
      menu.hidden=false;
      menu.innerHTML=lista.length?lista.map((it,i)=>`<button type="button" class="nt-slash-it${i===sel?' sel':''}" data-i="${i}"><b>${esc(it[0])}</b><small>${esc(it[1])}</small></button>`).join(''):'<div class="nt-slash-vazio">Nada encontrado</div>';
      const r=props.clientRect?.();if(r){const vh=window.visualViewport?.height||innerHeight,vw=window.visualViewport?.width||innerWidth,vt=window.visualViewport?.offsetTop||0;menu.style.left=Math.max(8,Math.min(r.left,vw-250))+'px';const abaixo=r.bottom+6,acima=r.top-vt>180&&abaixo+260>vt+vh,espaco=acima?(r.top-vt-6):(vt+vh-abaixo);menu.style.maxHeight=Math.max(120,Math.min(260,espaco-12))+'px';menu.style.top=(acima?Math.max(vt+8,r.top-Math.min(260,menu.offsetHeight||260,espaco-12)-6):abaixo)+'px'}
      menu.querySelector('.sel')?.scrollIntoView({block:'nearest'});
    };
    const fecha=()=>{menu?.remove();menu=null};
    return [TT.Suggestion({editor:this.editor,char,allowSpaces,pluginKey:new TT.pm.state.PluginKey(nome),allow,
      items:({query})=>itens(query),
      command:({editor,range,props:it})=>comando(editor,range,it),
      render:()=>({
        onStart:p=>{props=p;lista=p.items;sel=0;menu=document.createElement('div');menu.className='nt-slash';menu.setAttribute('role','listbox');
          menu.addEventListener('mousedown',e=>e.preventDefault());
          menu.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b)props.command(lista[+b.dataset.i])});
          c.el.appendChild(menu);pinta()},
        onUpdate:p=>{props=p;lista=p.items;sel=Math.min(sel,Math.max(0,lista.length-1));pinta()},
        onKeyDown:({event:e})=>{
          if(e.key==='Escape'){fecha();return true}
          if(!lista.length)return false;
          if(e.key==='ArrowDown'){sel=(sel+1)%lista.length;pinta();return true}
          if(e.key==='ArrowUp'){sel=(sel-1+lista.length)%lista.length;pinta();return true}
          if(e.key==='Enter'||e.key==='Tab'){props.command(lista[sel]);return true}
          return false},
        onExit:fecha,
      })})];
  }});
}
const ntSlash=c=>ntSugestao(c,{nome:'slashNotas',char:'/',allowSpaces:true,
  allow:({state,range})=>state.doc.resolve(range.from).parent.type.name!=='detailsSummary',
  itens:query=>{
    if(/^\s/.test(query))return [];
    const ws=ntSemAcento(query).trim().split(/\s+/).filter(Boolean);
    if(query.includes(' ')&&ws.length){
      const primeira=ws[0];
      const temMulti=NT_SLASH.some(it=>it[0].includes(' ')&&ntSemAcento(it[0]+' '+it[2]).includes(primeira));
      if(!temMulti)return [];
    }
    return NT_SLASH.filter(it=>!(c.pagina&&c.pagina!=='notas'&&it[0]==='Importar do Notion')&&!(it[0]==='Tabela'&&c.ed?.isActive('table'))&&(!ws.length||ws.every(w=>ntSemAcento(it[0]+' '+it[2]).includes(w))));
  },
  comando:(editor,range,it)=>{
    const ch=editor.chain().focus().deleteRange(range);
    if(it[3]){it[3](ch).run();return}
    ch.run();if(it[0]==='Página')ntPaginaDoSlash(c);else if(it[0]==='Página nova')ntPaginaNovaDoSlash(c);else if(it[0]==='Frase')ntFrasesEscolhe(c);else if(it[0]==='Importar do Notion')ntNotionEscolhe();else ntEscolheImagem(c);
  }});

// ----- Barra fixa de formatação (no topo da página e no painel de cada página) + barra da imagem -----
// Os botões não roubam o foco: mousedown é cancelado (só o campo do link recebe foco). Sem bolha ao selecionar texto (1.41).
const NT_BARRA=[
  ['undo',NT_SVG.undo,'Desfazer (Ctrl+Z)'],['redo',NT_SVG.redo,'Refazer (Ctrl+Y)'],
  ['bold','<b>B</b>','Negrito (Ctrl+B)'],['italic','<i>I</i>','Itálico (Ctrl+I)'],['underline','<u>U</u>','Sublinhado (Ctrl+U)'],['strike','<s>S</s>','Tachado (Ctrl+Shift+S)'],
  ['cor','A▾','Cor do texto e realce (Ctrl+Shift+H aplica a cor padrão)'],['imagem',NT_SVG.img,'Inserir imagens (várias de uma vez)'],['link',NT_SVG.link,'Inserir link (Ctrl+K)'],
  ['toggle','▸','Toggle (> )'],['ul','•≡','Lista com marcadores (- )'],['ol','1≡','Lista numerada (1. )'],
  ['outdent',NT_SVG.outdent,'Recuar menos (Shift+Tab)'],['indent',NT_SVG.indent,'Recuar mais (Tab)'],
  ['toggles',NT_SVG.toggles,'Abrir ou fechar todos os toggles (Ctrl+Alt+T)'],['sel-multi',NT_SVG.selMulti,'Selecionar vários blocos por toque'],null,
  ['frase','✚<span class="nt-bt-t"> Frase</span>','Salvar o texto selecionado como frase-padrão (insira com /Frase)'],['frases',NT_SVG.clip,'Gerenciar frases-padrão'],['hist',`${NT_SVG.hist}<span class="nt-bt-t"> Histórico</span>`,'Histórico de versões das notas'],null,
  ['atalhos',`${NT_SVG.kbd}<span class="nt-bt-t"> Atalhos</span>`,'Atalhos e funções (Ctrl+/)']];
const NT_BARRA_OCULTA=['frase','frases','hist','atalhos'];   // 1.49/1.50: escondidos da barra (Histórico e Atalhos foram para o menu ⋯)
const NT_BARRA_ATIVO={bold:'bold',italic:'italic',underline:'underline',strike:'strike',toggle:'details',ul:'bulletList',ol:'orderedList'};
// Paleta: cada cor é uma linha com amostra grande na cor de verdade (A para texto, quadrado cheio para fundo), o nome e a estrela que a faz padrão do Ctrl+Shift+H.
// (As variáveis --ntc-/--ntb- valem também em .nt-barra no CSS: a paleta fica fora do .nt-ed.)
const ntPaletaHtml=tipo=>NT_CORES.map(([k,n])=>`<div class="nt-cor"><button type="button" class="nt-sw" data-cor="${tipo}:${k}" title="${n}" aria-label="${tipo==='texto'?'Texto':'Fundo'} ${n}"><span class="nt-amo ${tipo}" style="${tipo==='texto'?`color:var(--ntc-${k})`:`background:var(--ntb-${k})`}">${tipo==='texto'?'A':''}</span><span class="nt-nome">${n}</span></button><button type="button" class="nt-star" data-padrao="${tipo}:${k}" title="Definir como cor padrão do Ctrl+Shift+H" aria-label="Definir ${tipo==='texto'?'texto':'fundo'} ${n} como padrão do Ctrl+Shift+H" aria-pressed="false">☆</button></div>`).join('');
function ntPaletaPinta(c){
  const pad=ntCorPadrao();
  for(const st of c.barra?.querySelectorAll('.nt-star')||[]){const on=!!pad&&st.dataset.padrao===pad.tipo+':'+pad.cor;st.classList.toggle('on',on);st.textContent=on?'★':'☆';st.setAttribute('aria-pressed',String(on))}
}
function ntBselBarAtualiza(c){
  if(typeof document==='undefined')return;
  const ctx=c||NT;
  const pos=ctx?.ed?ntBselPos(ctx.ed.state):[];
  let bar=document.getElementById('nt_bsel_bar');
  if(!pos.length){bar?.remove();return}
  if(!bar){
    bar=document.createElement('div');bar.id='nt_bsel_bar';bar.className='nt-bsel-bar';bar.setAttribute('role','toolbar');bar.setAttribute('aria-label','Ações dos blocos selecionados');
    bar.innerHTML=`<span class="nt-bsel-n"></span><button type="button" data-bs="copiar" title="Copiar" aria-label="Copiar">${NT_SVG.copy}</button><button type="button" data-bs="cortar" title="Recortar" aria-label="Recortar">${NT_SVG.scissors}</button><button type="button" data-bs="mover" title="Mover para página" aria-label="Mover para página">${NT_SVG.ext}</button><button type="button" data-bs="apagar" title="Apagar" aria-label="Apagar">${NT_SVG.trash}</button><button type="button" data-bs="fim" class="nt-bsel-ok">Concluir</button>`;
    bar.addEventListener('click',e=>{
      const bt=e.target.closest('[data-bs]');if(!bt)return;
      const cc=bar._c;if(!cc?.ed)return;
      const g=ntBselPos(cc.ed.state),a=bt.dataset.bs;
      if(a==='fim'){cc.selMultiMode=false;cc.ed.view.dispatch(ntBselMeta(cc.ed.state.tr,[]));ntBarraPinta(cc);bar.remove();return}
      if(!g.length)return;
      if(a==='copiar'){if(!ntCopiaRica(cc,null,false)){const rs=ntBselIntervalos(cc.ed.state.doc,g),t=rs.map(r=>cc.ed.state.doc.textBetween(r.from,r.to,'\n','\n')).join('\n');navigator.clipboard?.writeText(t).then(()=>toast('Copiado.'),()=>toast('Não consegui copiar.'))}return}
      if(a==='cortar'){ntLazySel(cc);const g2=ntBselPos(cc.ed.state);if(!g2.length)return;if(!ntCopiaRica(cc,null,true)){const docOrig=cc.ed.state.doc,rs=ntBselIntervalos(docOrig,g2),t=rs.map(r=>docOrig.textBetween(r.from,r.to,'\n','\n')).join('\n');navigator.clipboard?.writeText(t).then(()=>{if(!cc.ed||cc.ed.view.isDestroyed||cc.ed.state.doc!==docOrig){toast('Copiado. O texto mudou antes de recortar; nada foi apagado.');return}ntBselApaga(cc.ed.view,g2);ntToastDesfazer('Blocos recortados.',()=>cc.ed?.chain().focus().undo().run())},()=>toast('Não consegui copiar.'))}return}
      if(a==='mover'){ntMoverParaPaginaModal(cc,[...g]);return}
      if(a==='apagar'){ntBselApaga(cc.ed.view,g);ntToastDesfazer(`${g.length} bloco${g.length>1?'s':''} apagado${g.length>1?'s':''}.`,()=>cc.ed?.chain().focus().undo().run())}
    });
    ntPilhaPoe(bar);
  }
  bar._c=ctx;
  const nEl=bar.querySelector('.nt-bsel-n');if(nEl)nEl.textContent=`${pos.length} selecionado${pos.length>1?'s':''}`;
}
function ntBarra(c){
  const b=document.createElement('div'),sw=ntPaletaHtml;
  b.className='nt-barra';
  b.innerHTML=`<div class="nt-barra-l" role="toolbar" aria-label="Formatação">${NT_BARRA.filter(x=>x&&!NT_BARRA_OCULTA.includes(x[0])).map(x=>`<button type="button" data-m="${x[0]}" title="${x[2]}" aria-label="${x[2]}">${x[1]}</button>`).join('')}</div>
    <div class="nt-pop nt-link" hidden><input type="text" class="nt-link-in" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="Endereço do link (vazio remove)" aria-label="Endereço do link"><button type="button" data-m="link-ok" title="Aplicar">OK</button><button type="button" data-m="link-x" title="Cancelar" aria-label="Cancelar">${NT_SVG.x}</button></div>
    <div class="nt-pop nt-paleta" hidden><div class="nt-paleta-t">Cor do texto</div><div class="nt-paleta-l">${sw('texto')}</div><div class="nt-paleta-t">Cor de fundo (realce)</div><div class="nt-paleta-l">${sw('fundo')}</div><div class="nt-paleta-dica">☆ marca a cor padrão do Ctrl+Shift+H (clique de novo para desmarcar)</div><button type="button" class="nt-sem-cor" data-cor="nenhuma">Sem cor</button></div>`;
  b.addEventListener('mousedown',e=>{if(!e.target.closest('input'))e.preventDefault()});
  const inp=b.querySelector('.nt-link-in'),pop=b.querySelector('.nt-link'),pal=b.querySelector('.nt-paleta');
  inp.addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();ntLinkAplica(c,e.target.value)}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();ntLinkCancela(c)}
  });
  inp.addEventListener('blur',()=>setTimeout(()=>{if(!pop.contains(document.activeElement))pop.hidden=true},150));   // clicou fora: fecha
  b.addEventListener('click',e=>{
    const bt=e.target.closest('button');if(!bt||!c.ed)return;const m=bt.dataset.m,ch=()=>c.ed.chain().focus();
    if(m==='link-ok'){ntLinkAplica(c,inp.value);return}
    if(m==='link-x'){ntLinkCancela(c);return}
    if(bt.dataset.padrao){const[t,k]=bt.dataset.padrao.split(':'),p=ntCorPadraoSet(t,k);ntPaletaPinta(c);toast(p?`Ctrl+Shift+H agora aplica ${t==='texto'?'a cor de texto':'o fundo'} ${NT_CORES.find(x=>x[0]===k)[1].toLowerCase()}.`:'Cor padrão removida: Ctrl+Shift+H volta ao fundo amarelo.');return}
    if(bt.dataset.cor){if(bt.dataset.cor==='nenhuma')ntSemCor(c.ed);else{const[t,k]=bt.dataset.cor.split(':');ntAplicaCor(c.ed,t,k)}pal.hidden=true;ntBarraPinta(c);return}
    if(!m)return;
    if(m==='undo')ch().undo().run();
    else if(m==='redo')ch().redo().run();
    else if(m==='bold')ch().toggleBold().run();else if(m==='italic')ch().toggleItalic().run();else if(m==='underline')ch().toggleUnderline().run();else if(m==='strike')ch().toggleStrike().run();
    else if(m==='link'){ntLink(c);return}
    else if(m==='toggle'){
      if(c.ed.isActive('details')){
        const $=c.ed.state.selection.$from;
        for(let d=$.depth;d>=1;d--){const n=$.node(d);if(n.type.name==='details'&&c.lazy?.has(n.attrs?.id)){ntGaranteToggleMontado(c,c.ed,n);break}}
        ch().unsetDetails().run();
      }else ch().command(ntLinhaViraToggle).run();
    }
    else if(m==='ul'){
      const $=c.ed.state.selection.$from;
      if($.parent.type.name==='detailsSummary'){ntGaranteToggleMontado(c,c.ed,$.node($.depth-1));ch().command(a=>ntToggleViraLista(a,c)).run()}
      else ch().toggleBulletList().run();
    }
    else if(m==='ol')ch().toggleOrderedList().run();
    else if(m==='outdent')ntTab(c.ed,true);
    else if(m==='indent')ntTab(c.ed,false);
    else if(m==='toggles'){ntTodosNo(c);return}
    else if(m==='sel-multi'){
      c.selMultiMode=!c.selMultiMode;
      if(!c.selMultiMode){c.ed.view.dispatch(ntBselMeta(c.ed.state.tr,[]));ntBselBarAtualiza(c)}
      else toast('Toque nos blocos para selecionar.');
    }
    else if(m==='imagem'){ntEscolheImagem(c);return}
    else if(m==='cor'){if(pal.hidden){pop.hidden=true;ntPaletaPinta(c);ntPopPos(pal,bt)}else pal.hidden=true;return}
    else if(m==='atalhos'){ntAtalhosAbre();return}
    else if(m==='frase'){ntFraseSalvaSel(c);return}
    else if(m==='frases'){ntFrasesGerencia();return}
    else if(m==='hist'){ntHistAbre(c);return}
    ntBarraPinta(c);
  });
  c.barra=b;return b;
}
// Estado ativo dos botões (negrito, título, lista…) conforme o cursor/seleção.
function ntBarraPinta(c){
  const e=c.ed,b=c.barra;if(!e||!b)return;
  for(const bt of b.querySelectorAll('.nt-barra-l [data-m]')){
    const m=bt.dataset.m;let on=false;
    if(m==='undo'){const dis=!e.can().undo();if(bt.disabled!==dis)bt.disabled=dis;continue}
    if(m==='redo'){const dis=!e.can().redo();if(bt.disabled!==dis)bt.disabled=dis;continue}
    try{on=m==='cor'?!!(e.getAttributes('textStyle').color||e.getAttributes('textStyle').backgroundColor):m==='sel-multi'?!!c.selMultiMode:NT_BARRA_ATIVO[m]?e.isActive(NT_BARRA_ATIVO[m]):false}catch(x){}
    if(bt.classList.contains('on')!==on)bt.classList.toggle('on',on);
    if(m!=='atalhos'&&m!=='frase'&&m!=='frases'&&m!=='hist'&&m!=='outdent'&&m!=='indent'&&m!=='toggles'&&m!=='link'&&m!=='imagem'&&bt.getAttribute('aria-pressed')!==String(on))bt.setAttribute('aria-pressed',String(on));
  }
}

// ----- Alça ⋮⋮ (arrastar com mouse; clicar/tocar abre o menu Subir/Descer/Aninhar/Mover/Apagar) -----
let NT_DRAG_BLOCO=null;
const NT_ABA_ID='aba_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,7);
const NT_DRAG_MIME='application/x-radio-blocos';
const NT_DRAG_ACK_LS='bcbr_notas_drag_ack';
const NT_DRAG_PENDENTES=new Map();
const NT_DRAG_CONSUMIDOS=new Set();
const NT_DRAG_BC=(typeof BroadcastChannel==='function')?new BroadcastChannel('bcbr_notas_drag'):null;
const NT_DRAG_ANINHO_PX=28;

function ntBlocoDestHref(el){
  const pl=el?.closest?.('.nt-plink[data-pagina]');
  if(pl)return pl.dataset.pagina;
  const a=el?.closest?.('a[href]');
  if(!a)return null;
  const b=ntBlocoHref(a.getAttribute('href'));
  return b&&!b.b?b.p:null;
}
function ntLimpaAlvoToggle(){
  if(typeof document==='undefined')return;
  document.querySelectorAll('[data-type="details"].alvo-toggle').forEach(x=>x.classList.remove('alvo-toggle'));
}
function ntLimpaAlvoBloco(){
  if(typeof document==='undefined')return;
  document.querySelectorAll('.alvo-bloco').forEach(x=>x.classList.remove('alvo-bloco'));
}
// 2.13.2: imagem de arrasto sempre pequena (nunca o bloco inteiro) e limpeza se o navegador não mandar dragend.
function ntDragEtiqueta(e,txt){
  try{
    const t=String(txt||'').replace(/\s+/g,' ').trim(),b=document.createElement('div');
    b.textContent='⋮⋮ '+(t.length>40?t.slice(0,40)+'…':t||'bloco');
    b.style.cssText='position:fixed;top:-9999px;left:-9999px;max-width:320px;white-space:nowrap;overflow:hidden;padding:6px 12px;border-radius:8px;background:var(--card,#fff);color:var(--tx,#222);border:1px solid var(--pri,#3b82f6);font:600 13px sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.22)';
    document.body.appendChild(b);e.dataTransfer.setDragImage(b,14,14);setTimeout(()=>b.remove(),0);
  }catch(x){}
}
function ntFimArrastoPreso(){
  if(!NT_DRAG_BLOCO&&!document.querySelector('.nt-arrastando'))return;
  const c=NT_DRAG_BLOCO?.c;NT_DRAG_BLOCO=null;ntLimpaDropVisual();
  for(const x of [c,NT,NP]){if(x?.ed?.view){x.ed.view.dragging=null;x.grupoArrasto=null}}
}
if(typeof window!=='undefined'){
  for(const ev of ['drop','dragend','pointerup','mouseup','blur'])window.addEventListener(ev,()=>setTimeout(ntFimArrastoPreso,0),true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)ntFimArrastoPreso()});
}
function ntLimpaDropVisual(c){
  ntLimpaAlvoToggle();
  ntLimpaAlvoBloco();
  for(const x of c?[c]:[NT,NP]){
    if(!x)continue;
    x.el?.classList.remove('nt-arrastando');
    if(x.dropLinEl){x.dropLinEl.hidden=true;delete x.dropLinEl.dataset.label}
  }
}
function ntPosDentroDeBsel(doc,bsel,pos){
  if(!bsel?.length)return false;
  if(bsel.includes(pos))return true;
  return ntBselIntervalos(doc,bsel).some(r=>pos>=r.from&&pos<r.to);
}
function ntPosicoesArrasto(c,bloco){
  if(!c?.ed||!bloco)return [];
  const st=c.ed.state,doc=st.doc,g=ntBselPos(st);
  if(ntPosDentroDeBsel(doc,g,bloco.pos))return [...g];
  const sel=st.selection;
  if(!sel.empty&&sel instanceof TT.pm.state.TextSelection){
    const encontrados=[];
    const coleta=(pai,ini,desde=0)=>{
      pai.forEach((n,off,idx)=>{
        if(idx<desde)return;
        const p=ini+off,fim=p+n.nodeSize;
        if(fim<=sel.from||p>=sel.to)return;
        if(NT_LISTAS.includes(n.type.name)){coleta(n,p+1);return}
        if(p>=sel.from-1&&fim<=sel.to+1)encontrados.push(p);
        else if(n.type.name==='details'&&n.childCount===2){
          const sumFim=p+1+n.firstChild.nodeSize;
          if(sel.from<sumFim&&sel.to>p)encontrados.push(p);
          else coleta(n.lastChild,sumFim+1);
        }else if(ntEhItem(n)){
          if(n.firstChild?.type.name==='details'&&n.firstChild.childCount===2){
            const det=n.firstChild,sumFim=p+2+det.firstChild.nodeSize;
            if(sel.from<sumFim&&sel.to>p)encontrados.push(p);
            else{coleta(det.lastChild,sumFim+1);coleta(n,p+1,1)}
          }else{
            const p0Fim=p+1+n.firstChild.nodeSize;
            if(sel.from<p0Fim&&sel.to>p)encontrados.push(p);
            else coleta(n,p+1,1);
          }
        }else if(!n.isTextblock&&!n.isAtom&&n.content.size){
          coleta(n,p+1);
        }else encontrados.push(p);
      });
    };
    coleta(doc,0);
    if(encontrados.length>=2&&ntPosDentroDeBsel(doc,encontrados,bloco.pos))return encontrados;
  }
  return [bloco.pos];
}
function ntEhListaDeArrasto(doc,posicoes){
  if(!posicoes?.length)return false;
  return posicoes.every(p=>{const n=doc.nodeAt(p);return n&&ntEhItem(n)});
}
function ntNoDomRect(v,pos){
  try{
    const dom=v.nodeDOM(pos);
    if(dom instanceof Element){
      const r=dom.getBoundingClientRect();
      if(r.width||r.height)return {dom,rect:r};
    }
  }catch(e){}
  return null;
}
function ntBlocoSobCoords(v,e){
  const pm=v.dom.getBoundingClientRect();
  const x=Math.min(Math.max(e.clientX,pm.left+12),pm.right-4);
  const y=e.clientY;
  let res=null;
  try{res=v.posAtCoords({left:x,top:y})}catch(err){res=null}
  if(res){
    const doc=v.state.doc,b=res.inside>=0?ntBlocoPos(doc,res.inside):ntBlocoEm(doc,res.pos);
    if(b)return b;
  }
  let melhor=null,melhorDist=Infinity;
  v.state.doc.forEach((n,pos)=>{
    const info=ntNoDomRect(v,pos);if(!info)return;
    const d=y<info.rect.top?info.rect.top-y:(y>info.rect.bottom?y-info.rect.bottom:0);
    if(d<melhorDist){melhorDist=d;melhor={pos,node:n}}
  });
  return melhor;
}
function ntCalculaAlvoDrop(v,e,dragPosicoes,ehItensLista){
  if(!v||!e)return null;
  const doc=v.state.doc,rs=dragPosicoes?.length?ntBselIntervalos(doc,dragPosicoes):[];
  const emOrigem=p=>rs.some(r=>p>=r.from&&p<r.to);
  // 1. Cartão ou link de página na faixa central (25%-75%): soltar dentro daquela página
  const plDom=e.target?.closest?.('.nt-plink[data-pagina], p.nt-p-link > a[href]');
  if(plDom&&v.dom.contains(plDom)){
    const destId=ntBlocoDestHref(plDom);
    if(destId&&destId!==NT_PREL&&destId!==NT_LAUDOS&&destId!==NT_NLAUDOS&&destId!==NT_ATLAS){
      const pr=plDom.getBoundingClientRect(),relY=(e.clientY-pr.top)/Math.max(1,pr.height);
      const origC=NT_DRAG_BLOCO?.c;
      if(relY>=0.25&&relY<=0.75&&(!origC||destId!==origC.pagina)){
        return {tipo:'pagina',destId,dom:plDom.closest('.nt-plink, p.nt-p-link')||plDom};
      }
    }
  }
  // 2. Toggle direto pelo DOM (ex.: summary ou toggle fechado)
  const detDomHit=e.target?.closest?.('[data-type="details"]');
  if(detDomHit&&v.dom.contains(detDomHit)){
    const sum=detDomHit.querySelector(':scope > .nt-tgl-c > summary, :scope > .nt-tgl-c > [data-type="detailsSummary"]');
    const emCab=!detDomHit.classList.contains('is-open')||e.target.closest?.('summary, [data-type="detailsSummary"], .nt-seta')?.closest?.('[data-type="details"]')===detDomHit;
    if(emCab&&sum){
      const sr=sum.getBoundingClientRect();
      if(e.clientY>=sr.top-2&&e.clientY<=sr.bottom+2){
        let detPos=null;
        try{
          const pDom=v.posAtDOM(sum,0),$p=doc.resolve(pDom);
          for(let d=$p.depth;d>0;d--)if($p.node(d).type.name==='details'){detPos=$p.before(d);break}
        }catch(x){detPos=null}
        if(detPos!=null){
          if(emOrigem(detPos))return null;
          const detNode=doc.nodeAt(detPos),detIndent=detNode?.attrs?.indent||0;
          const relY=(e.clientY-sr.top)/Math.max(1,sr.height);
          const aberta=detDomHit.classList.contains('is-open');
          if(relY<0.25)return {tipo:'bloco',modo:'antes',pos:detPos,indent:detIndent,rect:sr,label:''};
          if(relY>0.75){
            if(aberta)return {tipo:'toggle-inicio',pos:detPos,dom:detDomHit,rect:sr,label:'Início do toggle'};
            if(e.clientX>=sr.left+NT_DRAG_ANINHO_PX)return {tipo:'toggle',pos:detPos,dom:detDomHit};
            return {tipo:'bloco',modo:'depois',pos:detPos,indent:detIndent,rect:sr,label:''};
          }
          return {tipo:'toggle',pos:detPos,dom:detDomHit};
        }
      }
    }
  }
  // 3. Bloco sob as coordenadas do ponteiro
  const b=ntBlocoSobCoords(v,e);
  if(!b)return null;
  if(emOrigem(b.pos))return null;
  const info=ntNoDomRect(v,b.pos);
  if(!info)return null;
  const rect=info.rect;
  const $b=doc.resolve(b.pos);
  // Se caiu em toggle (via fallback de margem)
  if(b.node.type.name==='details'){
    const sum=info.dom.querySelector(':scope > .nt-tgl-c > summary, :scope > .nt-tgl-c > [data-type="detailsSummary"]');
    const sr=sum?sum.getBoundingClientRect():rect;
    const relY=(e.clientY-sr.top)/Math.max(1,sr.height);
    const aberta=info.dom.classList.contains('is-open');
    const detIndent=b.node.attrs?.indent||0;
    if(relY<0.25)return {tipo:'bloco',modo:'antes',pos:b.pos,indent:detIndent,rect:sr,label:''};
    if(relY<=0.75)return {tipo:'toggle',pos:b.pos,dom:info.dom};
    if(aberta)return {tipo:'toggle-inicio',pos:b.pos,dom:info.dom,rect:sr,label:'Início do toggle'};
    if(e.clientX>=sr.left+NT_DRAG_ANINHO_PX)return {tipo:'toggle',pos:b.pos,dom:info.dom};
    return {tipo:'bloco',modo:'depois',pos:b.pos,indent:detIndent,rect:sr,label:''};
  }
  // Se caiu em item de lista
  if(ntEhItem(b.node)){
    let prim=null;try{prim=v.nodeDOM(b.pos+1)}catch(x){prim=null}
    const pr=prim instanceof Element?prim.getBoundingClientRect():null;
    const lr=(pr&&(pr.width||pr.height))?{left:rect.left,right:rect.right,top:pr.top,bottom:pr.bottom,width:rect.width,height:pr.height}:rect;
    const relY=(e.clientY-lr.top)/Math.max(1,lr.height);
    if(relY<0.30)return {tipo:'item',modo:'antes',pos:b.pos,rect:lr,label:''};
    if(relY<=0.70||e.clientX>=lr.left+NT_DRAG_ANINHO_PX)return {tipo:'item',modo:'dentro',pos:b.pos,rect:lr,label:'Dentro'};
    let dLista=$b.depth;
    while(dLista>1&&!NT_PAIS.has($b.node(dLista-1).type.name))dLista--;
    const listaPos=$b.before(dLista),listaNode=$b.node(dLista),listaInfo=ntNoDomRect(v,listaPos);
    if($b.parent===listaNode&&$b.index()===$b.parent.childCount-1&&listaInfo&&e.clientX<listaInfo.rect.left+14&&!emOrigem(listaPos)){
      return {tipo:'bloco',modo:'depois',pos:listaPos,indent:listaNode.attrs?.indent||0,rect:listaInfo.rect,label:'Fora da lista'};
    }
    return {tipo:'item',modo:'depois',pos:b.pos,rect:lr,label:''};
  }
  // Bloco comum dentro de doc, detailsContent ou item de lista
  const emItem=ntEhItem($b.parent);
  if(!NT_PAIS.has($b.parent.type.name)&&!emItem)return null;
  const relY=(e.clientY-rect.top)/Math.max(1,rect.height);
  const curIndent=emItem?0:(b.node.attrs?.indent||0);
  if(relY<0.45)return {tipo:'bloco',modo:'antes',pos:b.pos,indent:curIndent,rect,label:''};
  if(emItem)return {tipo:'bloco',modo:'depois',pos:b.pos,indent:0,rect,label:''};
  // Último filho de um toggle aberto: puxar bem à esquerda sai para logo depois do toggle
  if($b.parent.type.name==='detailsContent'&&$b.index()===$b.parent.childCount-1){
    const dDet=$b.depth-1,detPos=$b.before(dDet),detNode=$b.node(dDet),detInfo=ntNoDomRect(v,detPos);
    if(detInfo&&e.clientX<detInfo.rect.left+20&&!emOrigem(detPos)){
      return {tipo:'bloco',modo:'depois',pos:detPos,indent:detNode.attrs?.indent||0,rect:detInfo.rect,label:'Fora do toggle'};
    }
  }
  let indent=curIndent,label='';
  if(e.clientX>=rect.left+NT_DRAG_ANINHO_PX){indent=Math.min(8,curIndent+1);label='Dentro'}
  else if(curIndent>0&&e.clientX<rect.left-16){indent=Math.max(0,curIndent-1)}
  return {tipo:'bloco',modo:'depois',pos:b.pos,indent,rect,label};
}
function ntToggleAlvoDrop(v,e,dragPosicoes){
  const alvo=ntCalculaAlvoDrop(v,e,dragPosicoes,false);
  return alvo&&alvo.tipo==='toggle'?{pos:alvo.pos,dom:alvo.dom}:null;
}
function ntMostraIndicadorDrop(c,alvo){
  if(!c?.el)return;
  ntLimpaAlvoToggle();
  ntLimpaAlvoBloco();
  if(!c.dropLinEl){
    const ln=document.createElement('div');ln.className='nt-drop-lin';ln.hidden=true;
    c.el.appendChild(ln);c.dropLinEl=ln;
  }
  const ln=c.dropLinEl;
  if(!alvo){ln.hidden=true;delete ln.dataset.label;return}
  c.el.classList.add('nt-arrastando');
  if(alvo.tipo==='pagina'){
    ln.hidden=true;delete ln.dataset.label;
    alvo.dom?.classList.add('alvo-bloco');
    return;
  }
  if(alvo.tipo==='toggle'){
    ln.hidden=true;delete ln.dataset.label;
    alvo.dom?.classList.add('alvo-toggle');
    return;
  }
  const rc=c.el.getBoundingClientRect(),r=alvo.rect;
  if(!r){ln.hidden=true;return}
  let left=r.left-rc.left,top=r.top-rc.top,width=Math.max(80,r.width);
  if(alvo.tipo==='toggle-inicio'){
    left+=24;width=Math.max(60,width-24);top=r.bottom-rc.top;
  }else if(alvo.tipo==='item'){
    if(alvo.modo==='depois')top=r.bottom-rc.top;
    else if(alvo.modo==='dentro'){top=r.bottom-rc.top;left+=24;width=Math.max(60,width-24)}
  }else{
    if(alvo.modo==='depois')top=r.bottom-rc.top;
    const baseNode=c.ed?.state?.doc?.nodeAt(alvo.pos);
    const baseInd=baseNode?.attrs?.indent||0;
    const delta=(alvo.indent||0)-baseInd;
    if(delta!==0){left+=delta*28;width=Math.max(60,width-delta*28)}
  }
  ln.hidden=false;
  ln.style.left=left+'px';
  ln.style.top=top+'px';
  ln.style.width=width+'px';
  if(alvo.label)ln.dataset.label=alvo.label;else delete ln.dataset.label;
}
function ntClonarNosSemId(schema,nodesJson){
  const limpa=o=>{
    if(!o||typeof o!=='object')return o;
    if(Array.isArray(o))return o.map(limpa);
    const r={...o};
    if(r.attrs&&'id' in r.attrs){r.attrs={...r.attrs};delete r.attrs.id}
    if(r.content)r.content=r.content.map(limpa);
    return r;
  };
  return (nodesJson||[]).map(j=>schema.nodeFromJSON(limpa(j)));
}
function ntAjustaIndentNos(nodes,novoIndent){
  if(!nodes?.length||novoIndent==null)return nodes;
  const base=nodes[0].attrs?.indent||0;
  return nodes.map(n=>{
    if(!NT_COM_ID.includes(n.type.name))return n;
    const rel=Math.max(0,(n.attrs?.indent||0)-base);
    const ind=Math.min(8,Math.max(0,novoIndent+rel));
    const a={...n.attrs};
    if(ind>0)a.indent=ind;else delete a.indent;
    return n.type.create(a,n.content,n.marks);
  });
}
function ntExtrairItensLista(nodes){
  const out=[];
  for(const n of nodes){
    if(NT_LISTAS.includes(n.type.name))n.forEach(it=>out.push(it));
    else if(ntEhItem(n))out.push(n);
  }
  return out;
}
function ntAplicarDrop(c,nodes,ehItensLista,alvo,posicoesRemoverOrigem){
  if(!c?.ed||!nodes?.length||!alvo||alvo.tipo==='pagina')return false;
  const {state}=c.ed,doc=state.doc,tr=state.tr;
  const rsOrig=posicoesRemoverOrigem?.length?ntBselIntervalos(doc,posicoesRemoverOrigem):[];
  const {Fragment}=TT.pm.model;
  let abreDetPos=null,abreDetId=null,novasPos=[];
  if(alvo.tipo==='toggle'||alvo.tipo==='toggle-inicio'){
    const detNode=doc.nodeAt(alvo.pos);
    if(detNode?.type.name!=='details')return false;
    if(rsOrig.some(r=>alvo.pos>=r.from&&alvo.pos<r.to))return false;
    const inserir=ntAjustaIndentNos(nodes,0);
    const conteudo=detNode.lastChild,iniC=alvo.pos+1+detNode.firstChild.nodeSize+1,fimC=alvo.pos+detNode.nodeSize-2;
    const soVazio=conteudo.childCount===1&&conteudo.firstChild.type.name==='paragraph'&&!conteudo.firstChild.content.size;
    const $d=doc.resolve(alvo.tipo==='toggle-inicio'?iniC:fimC);
    if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(inserir)))return false;
    for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
    if(soVazio){
      const a=tr.mapping.map(iniC),b=tr.mapping.map(fimC);
      tr.replaceWith(a,b,inserir);
      novasPos=ntBselPosicoes(a,inserir);
    }else{
      const at=tr.mapping.map(alvo.tipo==='toggle-inicio'?iniC:fimC);
      tr.insert(at,inserir);
      novasPos=ntBselPosicoes(at,inserir);
    }
    abreDetPos=tr.mapping.map(alvo.pos);
    abreDetId=detNode.attrs.id;
  }else if(alvo.tipo==='item'){
    const itemNode=doc.nodeAt(alvo.pos);
    if(!itemNode||!ntEhItem(itemNode))return false;
    const itens=ntExtrairItensLista(nodes);
    const $it=doc.resolve(alvo.pos),listaPai=$it.parent;
    if(itens.length){
      const ehTaskDest=listaPai.type.name==='taskList';
      const convItem=(it,paraTask)=>paraTask
        ?(it.type.name==='taskItem'?it:state.schema.nodes.taskItem.create({checked:false},it.content))
        :(it.type.name==='listItem'?it:state.schema.nodes.listItem.create(null,it.content));
      if(alvo.modo==='dentro'){
        if(rsOrig.some(r=>(alvo.pos>=r.from&&alvo.pos<r.to)||(r.from>=alvo.pos&&r.to<=alvo.pos+itemNode.nodeSize)))return false;
        const ult0=itemNode.lastChild,listaDestTipo=ult0&&NT_LISTAS.includes(ult0.type.name)?ult0.type:listaPai.type;
        const itensOk=itens.map(it=>convItem(it,listaDestTipo.name==='taskList'));
        if(!listaDestTipo.validContent(Fragment.from(itensOk)))return false;
        for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
        const alvoMap=tr.mapping.map(alvo.pos),itemPosRem=tr.doc.nodeAt(alvoMap);
        if(!itemPosRem||!ntEhItem(itemPosRem))return false;
        const fimItem=alvoMap+itemPosRem.nodeSize-1,ult=itemPosRem.lastChild;
        if(ult&&NT_LISTAS.includes(ult.type.name)){
          const at=fimItem-1;
          tr.insert(at,itensOk);
          novasPos=ntBselPosicoes(at,itensOk);
        }else{
          const sub=listaPai.type.create(null,itensOk);
          tr.insert(fimItem,sub);
          novasPos=ntBselPosicoes(fimItem+1,itensOk);
        }
      }else{
        const insPos=alvo.modo==='antes'?alvo.pos:alvo.pos+itemNode.nodeSize;
        if(rsOrig.length&&insPos>=rsOrig[0].from&&insPos<=rsOrig[rsOrig.length-1].to&&rsOrig.every((r,i)=>i===0||r.from===rsOrig[i-1].to))return false;
        const itensOk=itens.map(it=>convItem(it,ehTaskDest));
        const $d=doc.resolve(insPos);
        if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(itensOk)))return false;
        for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
        const at=tr.mapping.map(insPos);
        tr.insert(at,itensOk);
        novasPos=ntBselPosicoes(at,itensOk);
      }
    }else{
      const inserir=ntAjustaIndentNos(nodes,0);
      if(alvo.modo==='dentro'){
        if(rsOrig.some(r=>(alvo.pos>=r.from&&alvo.pos<r.to)||(r.from>=alvo.pos&&r.to<=alvo.pos+itemNode.nodeSize)))return false;
        for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
        const alvoMap=tr.mapping.map(alvo.pos),itemPosRem=tr.doc.nodeAt(alvoMap);
        if(!itemPosRem||!ntEhItem(itemPosRem))return false;
        let insItem=alvoMap+itemPosRem.nodeSize-1,offAcc=0;
        for(let i=0;i<itemPosRem.childCount;i++){
          const ch=itemPosRem.child(i);
          if(NT_LISTAS.includes(ch.type.name)){insItem=alvoMap+1+offAcc;break}
          offAcc+=ch.nodeSize;
        }
        const $d=tr.doc.resolve(insItem);
        if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(inserir)))return false;
        tr.insert(insItem,inserir);
        novasPos=ntBselPosicoes(insItem,inserir);
      }else{
        const insPos=alvo.modo==='antes'?alvo.pos:alvo.pos+itemNode.nodeSize;
        if(rsOrig.length&&insPos>=rsOrig[0].from&&insPos<=rsOrig[rsOrig.length-1].to&&rsOrig.every((r,i)=>i===0||r.from===rsOrig[i-1].to))return false;
        const ehTask=listaPai.type.name==='taskList';
        const novosItens=inserir.map(n=>{
          const cont=n.type.name==='paragraph'?n:[state.schema.nodes.paragraph.create(),n];
          return ehTask?state.schema.nodes.taskItem.create({checked:false},cont):state.schema.nodes.listItem.create(null,cont);
        });
        const $d=doc.resolve(insPos);
        if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(novosItens)))return false;
        for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
        const at=tr.mapping.map(insPos);
        tr.insert(at,novosItens);
        novasPos=ntBselPosicoes(at,novosItens);
      }
    }
  }else if(alvo.tipo==='bloco'){
    const refNode=doc.nodeAt(alvo.pos);
    if(!refNode)return false;
    const insPos=alvo.modo==='antes'?alvo.pos:alvo.pos+refNode.nodeSize;
    if(rsOrig.some(r=>insPos>r.from&&insPos<r.to))return false;
    const inserir=ntAjustaIndentNos(nodes,alvo.indent||0);
    const $d=doc.resolve(insPos);
    if(!$d.parent.canReplace($d.index(),$d.index(),Fragment.from(inserir)))return false;
    for(const r of rsOrig.slice().reverse())ntBselRemove(tr,r.from);
    const at=tr.mapping.map(insPos);
    tr.insert(at,inserir);
    novasPos=ntBselPosicoes(at,inserir);
  }else return false;
  const manterSel=novasPos.length>1?novasPos:[];
  if(novasPos.length){try{tr.setSelection(TT.pm.state.Selection.near(tr.doc.resolve(Math.min(novasPos[0]+1,tr.doc.content.size))))}catch(x){}}
  c.ed.view.dispatch(ntBselMeta(tr,manterSel).scrollIntoView());
  if(abreDetId)ntAbertoSalva(abreDetId,true);
  if(abreDetPos!=null){const dom=c.ed.view.nodeDOM(abreDetPos);if(dom instanceof Element)ntPoeAberto(dom,true)}
  return true;
}
function ntMoverBlocosParaToggle(c,posicoes,detPos){
  if(!c?.ed||!posicoes?.length||detPos==null)return false;
  let detNode0=c.ed.state.doc.nodeAt(detPos);
  if(detNode0?.type.name!=='details')return false;
  if(c.lazy?.size){
    const rs0=ntBselIntervalos(c.ed.state.doc,posicoes);
    const trExp=c.ed.state.tr;
    if(detNode0.attrs.id)ntLazyTr(c,c.ed.state,trExp,{id:detNode0.attrs.id,raso:true});
    if(rs0.length)ntLazyTr(c,c.ed.state,trExp,{de:rs0[0].from,ate:rs0[rs0.length-1].to});
    if(trExp.docChanged){
      c.ed.view.dispatch(trExp.setMeta('addToHistory',false).setMeta('ntRemoto',true));
      posicoes=posicoes.map(p=>trExp.mapping.map(p));
      detPos=trExp.mapping.map(detPos);
    }
  }
  const rs=ntBselIntervalos(c.ed.state.doc,posicoes);
  const nodes=ntBselNos(c.ed.state.doc,rs);
  return ntAplicarDrop(c,nodes,false,{tipo:'toggle',pos:detPos},posicoes);
}
async function ntInserirNosEmPagina(c,nodes,destId){
  if(!destId||!nodes?.length||destId===NT_PREL||destId===NT_LAUDOS||destId===NT_NLAUDOS||destId===NT_ATLAS){toast('Não é possível mover blocos para esta página.');return false}
  let dest;
  try{dest=await SyncNotas.abrirPagina(destId)}catch(e){dest=null}
  if(!dest){toast('Não consegui abrir a página de destino.');return false}
  const agora=ntAgora();
  const novos=nodes.map(n=>{
    const id=ntNovoId(),js=n.toJSON?n.toJSON():JSON.parse(JSON.stringify(n));
    if(NT_COM_ID.includes(js.type))js.attrs={...(js.attrs||{}),id};
    if(js.attrs?.indent){js.attrs={...js.attrs};delete js.attrs.indent}
    return {id,atualizado:agora,conteudo:js};
  });
  const destBlocos=[...(dest.doc?.blocos||[]),...novos];
  const destSalva={...dest,doc:{v:1,blocos:destBlocos},atualizado:agora};
  SyncNotas.salvarPagina(destSalva);
  const outro=c===NT?NP:NT;
  if(outro?.ed&&outro.pagina===destId){
    outro.paginaDados=destSalva;outro.shown=destBlocos;
    outro.ed.commands.setContent(ntDocumento(ntLazyBlocos(outro,destBlocos)),{emitUpdate:false});
  }
  const nomeDest=dest.titulo||pgAcharMeta(destId)?.titulo||'outra página';
  toast(novos.length>1?`${novos.length} blocos movidos para "${nomeDest}".`:`Movido para "${nomeDest}".`);
  return true;
}
async function ntMoverBlocosParaPagina(c,posicoes,destId){
  if(!c?.ed||!destId||destId===c.pagina||!posicoes?.length)return false;
  if(destId===NT_PREL||destId===NT_LAUDOS||destId===NT_NLAUDOS||destId===NT_ATLAS){toast('Não é possível mover blocos para esta página.');return false}
  const st0=c.ed.state,rs0=ntBselIntervalos(st0.doc,posicoes);
  if(!rs0.length)return false;
  if(c.lazy?.size)ntLazyExp(c,{de:rs0[0].from,ate:rs0[rs0.length-1].to});
  const st=c.ed.state,rs=ntBselIntervalos(st.doc,posicoes);
  if(!rs.length)return false;
  const nodes=ntBselNos(st.doc,rs);
  if(!nodes.length)return false;
  const ok=await ntInserirNosEmPagina(c,nodes,destId);
  if(!ok)return false;
  const tr=c.ed.state.tr;
  for(const r of rs.slice().reverse())ntBselRemove(tr,r.from);
  c.ed.view.dispatch(ntBselMeta(tr,[]).scrollIntoView());
  ntSalvaDoc(c);
  return true;
}
function ntEnviaAckDrag(dragId,abaOrigem){
  if(!dragId||!abaOrigem)return;
  const msg={tipo:'movido',dragId,abaOrigem,t:Date.now()};
  try{NT_DRAG_BC?.postMessage(msg)}catch(e){}
  try{localStorage.setItem(NT_DRAG_ACK_LS,JSON.stringify(msg))}catch(e){}
}
function ntProcessaAckDrag(msg){
  if(!msg||msg.tipo!=='movido'||msg.abaOrigem!==NT_ABA_ID||!msg.dragId)return;
  const pend=NT_DRAG_PENDENTES.get(msg.dragId);
  if(!pend)return;
  NT_DRAG_PENDENTES.delete(msg.dragId);
  clearTimeout(pend.timer);
  const {c,posicoes,paginaOrigem,docSnap}=pend;
  if(!c?.ed||c.pagina!==paginaOrigem)return;
  if(c.ed.state.doc!==docSnap){
    toast('O bloco foi copiado para a outra aba, mas esta página mudou — confira se não ficou duplicado.');
    return;
  }
  const rs=ntBselIntervalos(c.ed.state.doc,posicoes);
  if(!rs.length)return;
  const tr=c.ed.state.tr;
  for(const r of rs.slice().reverse())ntBselRemove(tr,r.from);
  c.ed.view.dispatch(ntBselMeta(tr,[]).scrollIntoView());
  ntSalvaDoc(c);
}
if(NT_DRAG_BC)NT_DRAG_BC.onmessage=e=>ntProcessaAckDrag(e.data);
if(typeof window!=='undefined'){
  window.addEventListener('storage',e=>{
    if(e.key!==NT_DRAG_ACK_LS||!e.newValue)return;
    try{ntProcessaAckDrag(JSON.parse(e.newValue))}catch(x){}
  });
}
function ntEhDragExternoRadio(e){
  if(NT_DRAG_BLOCO)return false;
  const types=e?.dataTransfer?.types;
  return !!types&&Array.from(types).includes(NT_DRAG_MIME);
}
function ntLerPayloadDrag(e){
  try{
    const raw=e?.dataTransfer?.getData(NT_DRAG_MIME);
    if(!raw)return null;
    const p=JSON.parse(raw);
    return p&&Array.isArray(p.nodes)&&p.nodes.length?p:null;
  }catch(x){return null}
}
function ntExecutaDropEditor(c,e){
  if(NT_DRAG_BLOCO){
    const {c:origC,pos,ehItensLista,dragId}=NT_DRAG_BLOCO;
    const alvo=ntCalculaAlvoDrop(c.ed.view,e,origC===c?pos:[],ehItensLista);
    NT_DRAG_BLOCO=null;
    if(dragId){const p=NT_DRAG_PENDENTES.get(dragId);if(p){clearTimeout(p.timer);NT_DRAG_PENDENTES.delete(dragId)}}
    if(origC.ed?.view)origC.ed.view.dragging=null;origC.grupoArrasto=null;
    ntLimpaDropVisual(c);
    if(!alvo)return false;
    if(alvo.tipo==='pagina'){
      ntMoverBlocosParaPagina(origC,pos,alvo.destId);return true;
    }
    if(origC===c){
      if(c.lazy?.size&&(alvo.tipo==='toggle'||alvo.tipo==='toggle-inicio')){
        const detN=c.ed.state.doc.nodeAt(alvo.pos);
        if(detN?.attrs?.id){
          const trExp=c.ed.state.tr;
          ntLazyTr(c,c.ed.state,trExp,{id:detN.attrs.id,raso:true});
          if(trExp.docChanged){
            c.ed.view.dispatch(trExp.setMeta('addToHistory',false).setMeta('ntRemoto',true));
            alvo.pos=trExp.mapping.map(alvo.pos);
            const mappedPos=pos.map(p=>trExp.mapping.map(p));
            const rs=ntBselIntervalos(c.ed.state.doc,mappedPos);
            const nodes=ntBselNos(c.ed.state.doc,rs);
            return ntAplicarDrop(c,nodes,ehItensLista,alvo,mappedPos);
          }
        }
      }
      const rs=ntBselIntervalos(c.ed.state.doc,pos);
      if(!rs.length)return false;
      const nodes=ntBselNos(c.ed.state.doc,rs);
      return ntAplicarDrop(c,nodes,ehItensLista,alvo,pos);
    }
    // Entre NT e NP (mesma aba)
    if(origC.pagina===c.pagina){
      toast('Esta página já está aberta nos dois painéis.');
      return true;
    }
    const rs=ntBselIntervalos(origC.ed.state.doc,pos);
    const nodes=ntClonarNosSemId(c.ed.state.schema,ntBselNos(origC.ed.state.doc,rs).map(n=>n.toJSON()));
    if(ntAplicarDrop(c,nodes,ehItensLista,alvo,null)){
      const tr=origC.ed.state.tr;
      for(const r of rs.slice().reverse())ntBselRemove(tr,r.from);
      origC.ed.view.dispatch(ntBselMeta(tr,[]).scrollIntoView());
      ntSalvaDoc(origC);ntSalvaDoc(c);
      return true;
    }
    return false;
  }
  const payload=ntLerPayloadDrag(e);
  if(!payload||payload.abaId===NT_ABA_ID||NT_DRAG_CONSUMIDOS.has(payload.dragId))return false;
  ntLimpaDropVisual(c);
  if(payload.paginaOrigem===c.pagina){
    toast('Esta página já está aberta na outra aba.');
    return true;
  }
  const alvo=ntCalculaAlvoDrop(c.ed.view,e,[],!!payload.ehItensLista);
  if(!alvo)return false;
  const nodes=ntClonarNosSemId(c.ed.state.schema,payload.nodes);
  if(alvo.tipo==='pagina'){
    if(alvo.destId===payload.paginaOrigem){toast('O bloco já está nesta página.');return true}
    NT_DRAG_CONSUMIDOS.add(payload.dragId);
    if(NT_DRAG_CONSUMIDOS.size>30)NT_DRAG_CONSUMIDOS.delete(NT_DRAG_CONSUMIDOS.values().next().value);
    ntInserirNosEmPagina(c,nodes,alvo.destId).then(ok=>{if(ok)ntEnviaAckDrag(payload.dragId,payload.abaId);else NT_DRAG_CONSUMIDOS.delete(payload.dragId)});
    return true;
  }
  if(ntAplicarDrop(c,nodes,!!payload.ehItensLista,alvo,null)){
    NT_DRAG_CONSUMIDOS.add(payload.dragId);
    if(NT_DRAG_CONSUMIDOS.size>30)NT_DRAG_CONSUMIDOS.delete(NT_DRAG_CONSUMIDOS.values().next().value);
    ntSalvaDoc(c);
    ntEnviaAckDrag(payload.dragId,payload.abaId);
    toast(nodes.length>1?`${nodes.length} blocos movidos.`:'Bloco movido.');
    return true;
  }
  return false;
}
function ntMoverParaPaginaModal(c,posicoes){
  if(document.querySelector('.nt-qs')||!c?.ed||!posicoes?.length)return;
  const ov=ntModal('nt-frases nt-qs',`<div class="nt-modal-t"><b>Mover para página</b><button type="button" class="nt-x" aria-label="Fechar">${NT_SVG.x}</button></div><input type="text" class="nt-fr-q" placeholder="Buscar página ou pasta…" aria-label="Buscar página ou pasta" autocomplete="off"><div class="nt-fr-l" role="listbox"></div>`);
  const q=ov.querySelector('.nt-fr-q'),l=ov.querySelector('.nt-fr-l');let sel=0,it=[];
  const pastas=new Map(ntPastas().map(f=>[f.id,f.titulo]));
  const todas=()=>[...ntPaginas()].filter(p=>p.id!==c.pagina).sort((a,b)=>Number(!!b.fixada)-Number(!!a.fixada)||ntPgOrdem(a,b)).map(p=>({...p,pastaNome:pastas.get(ntPastaDa(p))||''}));
  const pinta=()=>{
    const raw=q.value.trim(),n=ntSemAcento(raw);
    it=todas().filter(p=>!n||ntSemAcento((p.titulo||'Sem título')+' '+p.pastaNome).includes(n));
    sel=Math.min(sel,Math.max(0,it.length-1));
    l.innerHTML=it.length?it.map((p,i)=>{
      const ehAtlas=p.pastaNome.trim().toLowerCase()==='atlas';
      const ocLbl=p.oculta?(ehAtlas?'Atlas':'↳ '+(pgAcharMeta(p.origem?.mae)?.titulo||'Subpágina')):'';
      const sub=[p.pastaNome?`${NT_SVG.folder} ${esc(p.pastaNome)}`:'',p.fixada?`${NT_SVG.pin} Fixada`:'',ocLbl?esc(ocLbl):''].filter(Boolean).join(' · ');
      return `<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>${esc(p.titulo||'Sem título')}</b>${sub?`<small>${sub}</small>`:''}</button>`;
    }).join(''):'<p class="mut">Nenhuma página encontrada.</p>';
  };
  const escolhe=p=>{ntModalFecha(ov);ntMoverBlocosParaPagina(c,posicoes,p.id)};
  q.addEventListener('input',()=>{sel=0;pinta()});
  q.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(it.length){sel=(sel+(e.key==='ArrowDown'?1:-1)+it.length)%it.length;pinta();l.querySelector('.sel')?.scrollIntoView({block:'nearest'})}}
    else if(e.key==='Enter'&&it[sel]){e.preventDefault();escolhe(it[sel])}
  });
  l.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b&&it[+b.dataset.i])escolhe(it[+b.dataset.i])});
  ov.querySelector('.nt-x').onclick=()=>ntModalFecha(ov);pinta();q.focus();
}
if(typeof document!=='undefined'){
  document.addEventListener('dragover',e=>{
    const externo=ntEhDragExternoRadio(e);
    if(!NT_DRAG_BLOCO&&!externo)return;
    const corpo=document.querySelector('.nt-corpo');
    if(corpo&&corpo.classList.contains('lat-off')&&!corpo.classList.contains('lat-hover')&&!ntMovel()&&(e.target.closest?.('#nt_lat_bt')||e.clientX<=28)){
      corpo.style.setProperty('--nt-lat-x',corpo.getBoundingClientRect().left+'px');corpo.classList.add('lat-hover');
    }
    const it=e.target.closest?.('#nt_lat .nt-pg-it[data-pg]:not([data-esp="1"])');
    document.querySelectorAll('#nt_lat .alvo-bloco').forEach(x=>{if(x!==it)x.classList.remove('alvo-bloco')});
    const origC=NT_DRAG_BLOCO?.c;
    if(it&&it.dataset.pg&&(!origC||it.dataset.pg!==origC.pagina)){
      ntLimpaDropVisual();
      e.preventDefault();
      if(e.dataTransfer)e.dataTransfer.dropEffect='move';
      it.classList.add('alvo-bloco');
      return;
    }
    const destC=NP?.ed&&NP.el?.contains(e.target)?NP:(NT?.ed&&NT.el?.contains(e.target)?NT:null);
    if(!destC?.ed?.view){ntLimpaDropVisual();return}
    const alvo=ntCalculaAlvoDrop(destC.ed.view,e,origC===destC?NT_DRAG_BLOCO.pos:[],NT_DRAG_BLOCO?.ehItensLista||false);
    if(alvo){
      e.preventDefault();
      if(e.dataTransfer)e.dataTransfer.dropEffect='move';
      ntMostraIndicadorDrop(destC,alvo);
    }else ntLimpaDropVisual(destC);
  });
  document.addEventListener('dragleave',e=>{
    if(!NT_DRAG_BLOCO&&!ntEhDragExternoRadio(e))return;
    if(!e.relatedTarget||e.clientX<=0||e.clientY<=0||e.clientX>=innerWidth||e.clientY>=innerHeight)ntLimpaDropVisual();
  });
  document.addEventListener('drop',e=>{
    if(e.defaultPrevented)return;
    const externo=ntEhDragExternoRadio(e);
    if(!NT_DRAG_BLOCO&&!externo)return;
    const it=e.target.closest?.('#nt_lat .nt-pg-it[data-pg]:not([data-esp="1"])');
    const destId=it?.dataset?.pg;
    if(destId){
      ntLimpaDropVisual();
      if(NT_DRAG_BLOCO&&destId===NT_DRAG_BLOCO.c.pagina)return;
      e.preventDefault();e.stopPropagation();
      if(NT_DRAG_BLOCO){
        const {c,pos,dragId}=NT_DRAG_BLOCO;NT_DRAG_BLOCO=null;
        if(dragId){const p=NT_DRAG_PENDENTES.get(dragId);if(p){clearTimeout(p.timer);NT_DRAG_PENDENTES.delete(dragId)}}
        if(c.ed?.view)c.ed.view.dragging=null;c.grupoArrasto=null;
        ntLateralFechaHover();
        ntMoverBlocosParaPagina(c,pos,destId);
      }else{
        const payload=ntLerPayloadDrag(e);
        if(payload&&payload.abaId!==NT_ABA_ID&&!NT_DRAG_CONSUMIDOS.has(payload.dragId)){
          if(destId===payload.paginaOrigem){toast('O bloco já está nesta página.');return}
          NT_DRAG_CONSUMIDOS.add(payload.dragId);
          if(NT_DRAG_CONSUMIDOS.size>30)NT_DRAG_CONSUMIDOS.delete(NT_DRAG_CONSUMIDOS.values().next().value);
          const targetC=NP?.ed?NP:NT;
          const nodes=targetC?.ed?ntClonarNosSemId(targetC.ed.state.schema,payload.nodes):payload.nodes;
          ntLateralFechaHover();
          ntInserirNosEmPagina(targetC,nodes,destId).then(ok=>{if(ok)ntEnviaAckDrag(payload.dragId,payload.abaId);else NT_DRAG_CONSUMIDOS.delete(payload.dragId)});
        }
      }
      return;
    }
    if(externo){
      const destC=NP?.ed&&NP.el?.contains(e.target)?NP:(NT?.ed&&NT.el?.contains(e.target)?NT:null);
      if(destC?.ed?.view){
        e.preventDefault();e.stopPropagation();
        ntExecutaDropEditor(destC,e);
      }else ntLimpaDropVisual();
    }
  });
}
function ntAlca(c){
  const al=document.createElement('div');al.className='nt-alca';al.contentEditable='false';al.draggable=true;al.hidden=true;al.title='Arrastar (clique para o menu)';al.textContent='⋮⋮';
  const menu=document.createElement('div');menu.className='nt-menu-bloco';menu.hidden=true;
  menu.innerHTML=[['copiar',`${NT_SVG.copy} Copiar`],['subir',`${NT_SVG.up} Subir`],['descer',`${NT_SVG.down} Descer`],['aninhar',`${NT_SVG.aninhar} Entrar no anterior`],['sair',`${NT_SVG.sair} Sair do nível`],['mover',`${NT_SVG.ext} Mover para página…`],['apagar',`${NT_SVG.trash} Apagar`]].map(([k,t])=>`<button type="button" data-a="${k}">${t}</button>`).join('');
  c.el.append(al,menu);c.alcaEl=al;c.menuEl=menu;
  const fechaMenu=()=>{try{if(menu._popover&&typeof menu.hidePopover==='function'&&menu.matches(':popover-open'))menu.hidePopover()}catch(x){}menu.hidden=true;menu._popover=false};
  menu.addEventListener('toggle',e=>{if(e.newState==='closed'){menu.hidden=true;menu._popover=false}});
  const bloco=()=>c.alvo!=null&&c.ed.state.doc.content.size>c.alvo?ntBlocoPos(c.ed.state.doc,c.alvo):null;
  const mostra=b=>{
    if(!b){al.hidden=true;return}
    c.alvo=b.pos;const dom=c.ed.view.nodeDOM(b.pos);if(!(dom instanceof Element)){al.hidden=true;return}
    const r=dom.getBoundingClientRect(),rc=c.el.getBoundingClientRect(),lh=parseFloat(getComputedStyle(dom).lineHeight)||24,lista=/^(listItem|taskItem)$/.test(b.node.type.name)&&dom.parentElement?dom.parentElement.getBoundingClientRect().left:r.left;   // item de lista: alça fica à esquerda da bolinha
    al.hidden=false;const alW=al.offsetWidth||20,alH=al.offsetHeight||24;al.style.top=(r.top-rc.top+Math.max(0,(lh-alH)/2)+1)+'px';al.style.left=Math.max(0,lista-rc.left-alW-4)+'px';
  };
  c.alcaMostra=mostra;
  c.el.addEventListener('mousemove',e=>{
    if(!c.ed||e.target.closest('.nt-alca,.nt-menu-bloco'))return;
    // A margem da lista não é um bloco do ProseMirror. Preserve o alvo no
    // caminho entre o texto e a alça, inclusive nos níveis aninhados.
    if(!al.hidden){
      const a=al.getBoundingClientRect(),dom=c.ed.view.nodeDOM(c.alvo);
      if(dom instanceof Element&&e.clientY>=a.top&&e.clientY<=a.bottom&&e.clientX>=a.left&&e.clientX<=Math.max(a.right,dom.getBoundingClientRect().left+4))return;
    }
    const v=c.ed.view,pm=v.dom.getBoundingClientRect(),x=Math.min(Math.max(e.clientX,pm.left+40),pm.right-2);
    const r=v.posAtCoords({left:x,top:e.clientY});if(!r)return;
    mostra(r.inside>=0?ntBlocoPos(c.ed.state.doc,r.inside):ntBlocoEm(c.ed.state.doc,r.pos));
  });
  al.addEventListener('dragstart',e=>{
    ntLazySel(c);const b=bloco();if(!b){e.preventDefault();return}
    let posicoes=ntPosicoesArrasto(c,b);
    if(c.lazy?.size){
      const rs0=ntBselIntervalos(c.ed.state.doc,posicoes);
      if(rs0.length){
        const trExp=c.ed.state.tr;
        ntLazyTr(c,c.ed.state,trExp,{de:rs0[0].from,ate:rs0[rs0.length-1].to});
        if(trExp.docChanged){
          c.ed.view.dispatch(trExp.setMeta('addToHistory',false).setMeta('ntRemoto',true));
          posicoes=posicoes.map(p=>trExp.mapping.map(p));
        }
      }
    }
    const doc=c.ed.state.doc,rs=ntBselIntervalos(doc,posicoes);
    const ehItensLista=ntEhListaDeArrasto(doc,posicoes);
    const nodes=ntBselNos(doc,rs);
    const dragId='d'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
    NT_DRAG_BLOCO={c,pos:posicoes,ehItensLista,dragId};
    if(NT_DRAG_PENDENTES.size>8){const old=NT_DRAG_PENDENTES.keys().next().value;clearTimeout(NT_DRAG_PENDENTES.get(old)?.timer);NT_DRAG_PENDENTES.delete(old)}
    NT_DRAG_PENDENTES.set(dragId,{c,posicoes:posicoes.slice(),paginaOrigem:c.pagina,docSnap:doc,timer:setTimeout(()=>NT_DRAG_PENDENTES.delete(dragId),60000)});
    const texto=rs.map(r=>doc.textBetween(r.from,r.to,'\n','\n')).join('\n');
    try{
      e.dataTransfer.setData(NT_DRAG_MIME,JSON.stringify({v:1,dragId,abaId:NT_ABA_ID,paginaOrigem:c.pagina,ehItensLista,nodes:nodes.map(n=>n.toJSON())}));
      e.dataTransfer.setData('text/plain',texto);
    }catch(x){}
    c.el.classList.add('nt-arrastando');
    if(posicoes.length>1){
      const v=c.ed.view,{Slice,Fragment}=TT.pm.model;
      c.grupoArrasto=posicoes.slice();v.dragging={slice:new Slice(Fragment.from(nodes),0,0),move:true};
      ntDragEtiqueta(e,`${posicoes.length} blocos`);
      e.dataTransfer.effectAllowed='copyMove';
      return;
    }
    const S=TT.pm.state,v=c.ed.view,sel=S.NodeSelection.create(v.state.doc,b.pos);
    v.dispatch(v.state.tr.setSelection(sel));v.dragging={slice:sel.content(),move:true};
    ntDragEtiqueta(e,texto);   // 2.13.2: etiqueta pequena; o fantasma do bloco inteiro (toggle com imagem) cobria a tela e às vezes ficava preso
    e.dataTransfer.effectAllowed='copyMove';
  });
  al.addEventListener('dragend',()=>{NT_DRAG_BLOCO=null;ntLimpaDropVisual();c.ed.view.dragging=null;c.grupoArrasto=null});
  al.addEventListener('click',()=>{
    const b=bloco();if(!b)return;
    if(!ntPosDentroDeBsel(c.ed.state.doc,ntBselPos(c.ed.state),b.pos))c.ed.commands.setNodeSelection(b.pos);
    c.ed.view.focus();   // a alça está fora do contenteditable: Delete/Backspace precisam voltar ao editor já neste clique
    if(!menu.hidden){fechaMenu();return}
    menu.hidden=false;
    if(typeof menu.showPopover==='function'){
      try{
        menu.setAttribute('popover','auto');
        const ra=al.getBoundingClientRect();
        menu.style.position='fixed';menu.style.margin='0';
        menu.showPopover();menu._popover=true;
        menu.style.top=Math.max(8,Math.min(ra.bottom+4,innerHeight-(menu.offsetHeight||220)-8))+'px';
        menu.style.left=Math.max(8,Math.min(ra.left,innerWidth-(menu.offsetWidth||190)-8))+'px';
        return;
      }catch(x){menu.removeAttribute('popover');menu.style.position='';menu.style.margin='';menu._popover=false}
    }
    menu.style.top=al.offsetTop+26+'px';menu.style.left=al.offsetLeft+'px';
  });
  menu.addEventListener('mousedown',e=>e.preventDefault());
  menu.addEventListener('click',e=>{
    const k=e.target.closest('[data-a]')?.dataset.a,b=bloco();fechaMenu();if(!k||!b)return;
    if(k==='copiar'){   // 1.75: copia a linha da alça (imagem como imagem; texto inteiro do bloco); grupo selecionado copia o grupo
      if(!ntPosDentroDeBsel(c.ed.state.doc,ntBselPos(c.ed.state),b.pos))c.ed.commands.setNodeSelection(b.pos);
      if(!ntCopiaRica(c,null,false)){const txt=c.ed.state.doc.textBetween(b.pos,b.pos+b.node.nodeSize,'\n','\n');navigator.clipboard?.writeText(txt).then(()=>toast('Copiado.'),()=>toast('Não consegui copiar.'))}
      return;
    }
    if(k==='mover'){
      const g=ntBselPos(c.ed.state),posicoes=ntPosDentroDeBsel(c.ed.state.doc,g,b.pos)?[...g]:[b.pos];
      ntMoverParaPaginaModal(c,posicoes);c.alvo=null;al.hidden=true;return;
    }
    const ed=c.ed;
    if(k==='apagar'){
      let posDel=b.pos,nodeDel=b.node;const idDel=b.node.attrs?.id||null;
      if(c.lazy?.size&&ntLazyExp(c,{de:b.pos,ate:b.pos+b.node.nodeSize})){
        let achado=null;
        if(idDel)ed.state.doc.descendants((n,p)=>{if(achado)return false;if(n.attrs?.id===idDel){achado={pos:p,node:n};return false}});
        const b2=achado||ntBlocoPos(ed.state.doc,Math.min(b.pos,Math.max(0,ed.state.doc.content.size-1)));
        if(b2){posDel=b2.pos;nodeDel=b2.node}
      }
      ed.view.dispatch(ed.state.tr.delete(posDel,posDel+nodeDel.nodeSize).scrollIntoView());
      ntToastDesfazer('Bloco apagado.',()=>{ed.chain().focus().undo().run()});
      c.alvo=null;al.hidden=true;return;
    }
    ed.chain().focus().setTextSelection(Math.min(b.pos+1,ed.state.doc.content.size)).run();
    if(k==='subir')ntSobeDesce(ed,b,-1);else if(k==='descer')ntSobeDesce(ed,b,1);
    else if(k==='aninhar')ntAninha(ed,b,false);else if(k==='sair')ntAninha(ed,b,true);
    c.alvo=null;al.hidden=true;
  });
}

// 1.63: após colar texto (Ctrl+V, simples ou rico, inclusive multi-bloco), garante o cursor no fim do conteúdo colado.
function ntColaCursorExt(){
  const {Plugin,PluginKey,Selection}=TT.pm.state;
  return TT.Extension.create({name:'colaCursorFim',addProseMirrorPlugins(){
    return [new Plugin({key:new PluginKey('colaCursorFim'),appendTransaction(trs,_,newState){
      const pi=trs.findIndex(t=>t.getMeta('paste')&&t.docChanged);if(pi<0)return null;
      const pt=trs[pi];let start=null,end=null;
      for(let i=pt.steps.length-1;i>=0;i--){
        let sf=null,st=null;
        pt.mapping.maps[i].forEach((_f,_t,nf,nt)=>{if(sf==null)sf=nf;st=nt});
        if(st!=null){start=pt.mapping.slice(i+1).map(sf,-1);end=pt.mapping.slice(i+1).map(st,1);break}
      }
      if(end==null)return null;
      try{
        const rp=pt.doc.resolve(end);
        if(rp.parent.isTextblock&&rp.parentOffset===0&&rp.before()>start)end=rp.before();
        for(let j=pi+1;j<trs.length;j++)end=trs[j].mapping.map(end,-1);
        const endOk=Math.max(0,Math.min(end,newState.doc.content.size));
        const $e=newState.doc.resolve(endOk),nb=$e.nodeBefore;
        const sel=nb?.type.name==='image'
          ?TT.pm.state.NodeSelection.create(newState.doc,endOk-nb.nodeSize)
          :Selection.near($e,-1);
        if(sel&&!newState.selection.eq(sel))return newState.tr.setSelection(sel).scrollIntoView().setMeta('addToHistory',false);
      }catch(e){}
      return null;
    }})];
  }});
}

// 2.9.0: parágrafo só com espaços (Word/PACS costumam mandar no fim do que foi copiado)
function ntParVazio(n){let ok=true;n.forEach(f=>{if(!f.isText||f.text.replace(/[\s\u00a0]/g,''))ok=false});return ok}
function ntExtensoes(c){
  const E=TT.ext;
  return [E.Document,E.Paragraph,E.Text,E.Heading.configure({levels:[1,2,3]}),E.Bold,E.Italic,E.Underline,E.Strike,
    E.Link.configure({openOnClick:false,autolink:true}),
    E.BulletList,E.OrderedList,E.ListItem,E.TaskList,E.TaskItem.configure({nested:true}),
    E.Blockquote.extend({addInputRules(){return []}}),   // "> " é toggle; citação só pelo menu "/"
    E.HorizontalRule,E.Table.configure({resizable:true,renderWrapper:true,cellMinWidth:60}),E.TableRow,E.TableHeader,E.TableCell,ntToggle(c),E.DetailsSummary,E.DetailsContent,ntDestaque(),ntImagem(c),ntPaginaLink(),
    E.TextStyle.extend({addAttributes(){return {...this.parent?.(),codigo:{default:null,parseHTML:el=>el.hasAttribute('data-codigo')?true:null,renderHTML:a=>a.codigo?{'data-codigo':'true',class:'nt-code'}:{}}}}}),E.Color,E.BackgroundColor,E.UndoRedo,E.Dropcursor.configure({color:'#5687be',width:2}),E.Gapcursor,E.TrailingNode.configure({notAfter:['paragraph','image']}),
    E.Placeholder.configure({placeholder:({node})=>node.type.name==='detailsSummary'?'Toggle':node.type.name==='heading'?'Título':"Digite '/' para ver os comandos"}),
    ntIds(),ntRecuoExt(),ntLinkPgCartaoExt(),ntRegraToggle(c),ntAtalhos(c),ntSlash(c),ntLembrete(),ntLembretePlugin(c),ntBuscaExt(),ntBselExt(c),ntAlvoExt(c),ntLazyExt(c),ntTglVazioExt(c),
    TT.Extension.create({name:'envioImagem',addProseMirrorPlugins(){return [ntPluginEnvio()]}}),ntColaCursorExt(),ntCarrosselExt()];
}
// Separa os blocos que o editor aceita dos inválidos (plano corrompido): um bloco ruim não derruba a aba nem apaga as outras notas.
function ntValidos(blocos){
  const bons=[],ruins=[];
  if(!Array.isArray(blocos))return {bons,ruins,corrompido:true};
  try{
    let sch=NT.ed?.state?.schema||NT._schema;
    if(!sch){const t=new TT.Editor({extensions:ntExtensoes(NT)});sch=NT._schema=t.schema;t.destroy()}
    for(const b of blocos){try{if(!b||typeof b.id!=='string')throw 0;sch.nodeFromJSON(b.conteudo).check();bons.push(b)}catch(e){ruins.push(b)}}
  }catch(e){return {bons:[],ruins:blocos,corrompido:true}}
  return {bons,ruins,corrompido:false};
}
const NT_PROG_LIM=100,NT_PROG_LOTE=60;
// Cria o editor do contexto `c` (página principal ou painel) com os `blocos`; `aoMudar` roda ~800 ms após parar de digitar (fora do caminho da tecla).
const NT_PG_HOLD_MS=280,NT_PG_MOVE_PX=6;
function ntEditor(c,blocos,aoMudar){
  c.el=document.createElement('div');c.el.className='nt-ed';
  c.ed=new TT.Editor({element:c.el,extensions:ntExtensoes(c),content:ntDocumento(ntLazyBlocos(c,blocos)),
    editorProps:{attributes:{class:'nt-pm','aria-label':c.pagina&&c.pagina!=='notas'?'Página':'Notas',spellcheck:'true'},
      transformPastedHTML:h=>h.replace(/<img\b(?![^>]*\b(?:data-nt-)?src="\.\/img\/)[^>]*>/gi,''),
      // 1.67: quebra de linha/parágrafo vazio no FIM do que foi copiado (PACS, Word, navegador) não vira linha nova: o cursor fica no fim da frase colada.
      transformPasted:(s,v)=>{
        let c=s.content;const {Slice,Fragment}=TT.pm.model;
        // 2.9.0: colar no título do toggle (inclusive Ctrl+Shift+V) não quebra o toggle: várias linhas viram uma só, cursor no fim
        if(v?.state.selection.$from.parent.type.name==='detailsSummary'&&c.childCount>1){
          const t=c.textBetween(0,c.size,' ',' ').replace(/[ \t]*\n+[ \t]*/g,' ').replace(/ {2,}/g,' ').trim();
          return t?new Slice(Fragment.from(v.state.schema.text(t)),0,0):Slice.empty;
        }
        while(c.childCount>1&&c.lastChild.type.name==='paragraph'&&ntParVazio(c.lastChild))c=c.cut(0,c.size-c.lastChild.nodeSize);
        return c===s.content?s:new Slice(c,s.openStart,c.lastChild.isTextblock?1:0);
      },
      handlePaste:(v,e)=>{
        const cd=e.clipboardData;if(!cd)return false;
        const html=cd.getData('text/html')||'',copiaImg=/data-nt-src="\.\/img\//.test(html);
        const texto=cd.getData('text/plain'),arq=[...(cd.items||[])].find(i=>i.kind==='file'&&/^image\//.test(i.type))?.getAsFile()||[...(cd.files||[])].find(f=>/^image\//.test(f.type));
        const ehImagem=copiaImg||(!!arq&&!(texto&&texto.trim()));
        if(ehImagem)ntImgSelEnter(v);   // 1.92.5: imagem selecionada + colar imagem = cola abaixo, sem apagar a selecionada
        else ntImgSelSubstitui(v);      // 1.86.0: imagem selecionada + colar texto = substitui a imagem
        if(copiaImg)return false;       // 1.56: cópia das próprias Notas (com imagens): o HTML recria os blocos de imagem
        if(arq&&texto&&texto.trim()){e.preventDefault();v.pasteText(texto);return true}   // Excel/Word trazem imagem + texto: cola o texto
        if(arq){e.preventDefault();ntInsereImagem(arq,undefined,c);return true}
        return false},
      handleKeyDown:(v,e)=>{if(e.key==='Enter'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&!e.isComposing&&ntImgSelEnter(v)){e.preventDefault();return true}if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='c'&&ntCopiaRica(c,e,false)){e.preventDefault();return true}return false},   // (o evento copy cobre o menu e os teclados sem Ctrl+C)
      handleDOMEvents:{
        beforeinput:(v,e)=>ntImgSelBeforeInput(v,e),
        mouseover:(v,e)=>{const d=c.lazy?.size&&e.target.closest?.('summary, .nt-seta')?.closest?.('[data-type="details"]');if(d?.dataset?.id)ntPreToggle(c,d.dataset.id);return false},   // 2.13.0
        pointerdown:(v,e)=>{
          {const d=c.lazy?.size&&e.target.closest?.('[data-type="details"]');if(d?.dataset?.id)ntPreToggle(c,d.dataset.id)}
          if(c._pgClique?.timer)clearTimeout(c._pgClique.timer);
          c._pgClique=null;
          if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey)return false;
          const a=e.target.closest?.('p.nt-p-link > a[href]'),b=a&&ntBlocoHref(a.getAttribute('href'));
          if(!b)return false;
          const info={a,t:Date.now(),x:e.clientX,y:e.clientY,segurou:false,timer:0};
          c._pgClique=info;
          info.timer=setTimeout(()=>{
            info.timer=0;info.segurou=true;
            if(!c.ed?.view||c._pgClique!==info||!info.a.isConnected)return;
            try{
              let pos=null;
              const r=v.posAtCoords({left:info.x,top:info.y});
              if(r){const $r=v.state.doc.resolve(r.pos);if($r.parent.type.name==='paragraph')pos=r.pos}
              if(pos==null)pos=v.posAtDOM(info.a,info.a.childNodes.length);
              if(pos!=null){
                v.dispatch(v.state.tr.setSelection(TT.pm.state.Selection.near(v.state.doc.resolve(pos))));
                v.focus();
              }
            }catch(x){}
          },NT_PG_HOLD_MS);
          return false;
        },
        pointermove:(v,e)=>{
          const info=c._pgClique;if(!info)return false;
          if(Math.hypot(e.clientX-info.x,e.clientY-info.y)>NT_PG_MOVE_PX){
            if(info.timer){clearTimeout(info.timer);info.timer=0}
            info.segurou=true;
          }
          return false;
        },
        pointerup:()=>{if(c._pgClique?.timer){clearTimeout(c._pgClique.timer);c._pgClique.timer=0}return false},
        pointercancel:()=>{if(c._pgClique?.timer)clearTimeout(c._pgClique.timer);c._pgClique=null;return false},
        touchstart:(_v,e)=>{
          c._tglToq=null;
          if(c.selMultiMode||e.touches.length>1||!window.matchMedia?.('(max-width:600px)').matches)return false;
          const t=e.changedTouches?.[0],sm=t&&e.target.closest?.('summary');
          if(!sm||!ntTglAreaLivre(sm,t.clientX,t.clientY))return false;
          c._tglToq={sm,x:t.clientX,y:t.clientY,mov:false,focado:!!document.activeElement?.closest?.('.ProseMirror')};
          return false;
        },
        touchmove:(_v,e)=>{
          const info=c._tglToq;if(!info)return false;
          if(e.touches.length>1){c._tglToq=null;return false}
          const t=e.changedTouches?.[0];
          if(t&&Math.hypot(t.clientX-info.x,t.clientY-info.y)>8)info.mov=true;
          return false;
        },
        touchcancel:()=>{c._tglToq=null;return false},
        touchend:(_v,e)=>{
          const info=c._tglToq;c._tglToq=null;if(!info||info.mov||c.selMultiMode)return false;
          const dom=info.sm.closest('[data-type="details"]');if(!dom)return false;
          e.preventDefault();e.stopPropagation();c._tglToqAt=Date.now();
          const a=!dom.classList.contains('is-open');ntAbreFixo(dom,a);ntAbertoSalva(dom.dataset.id,a,dom.dataset.imgTgl==='1');
          if(!info.focado&&document.activeElement?.closest?.('.ProseMirror'))document.activeElement.blur();
          return true;
        },
        click:(v,e)=>{
          if(c.selMultiMode&&!e.target.closest?.('.nt-alca,.nt-menu-bloco,.nt-bsel-bar,.nt-seta')){
            const r=v.posAtCoords({left:e.clientX,top:e.clientY});
            const b=r&&(r.inside>=0?ntBlocoPos(v.state.doc,r.inside):ntBlocoEm(v.state.doc,r.pos));
            if(b){
              e.preventDefault();e.stopPropagation();
              const cur=ntBselPos(v.state),has=cur.includes(b.pos);
              const bNode=v.state.doc.nodeAt(b.pos),bEnd=bNode?b.pos+bNode.nodeSize:b.pos;
              const next=has?cur.filter(p=>p!==b.pos):[...cur.filter(p=>{const nd=v.state.doc.nodeAt(p);return nd&&(p>=bEnd||p+nd.nodeSize<=b.pos)}),b.pos];
              v.dispatch(ntBselMeta(v.state.tr,next));
              ntBselBarAtualiza(c);
              return true;
            }
          }
          ntImgToque(c,e);if(ntTglToque(e,c))return true;
          const a=e.target.closest?.('a[href]'),b=a&&ntBlocoHref(a.getAttribute('href'));
          if(!b||e.button||e.ctrlKey||e.metaKey||e.shiftKey)return false;
          if(a.closest('p.nt-p-link')){
            const info=c._pgClique;c._pgClique=null;
            if(info?.timer)clearTimeout(info.timer);
            if(info&&info.a===a&&(info.segurou||(Date.now()-info.t>=NT_PG_HOLD_MS)||!v.state.selection.empty)){
              e.preventDefault();return true;
            }
          }
          e.preventDefault();if(b.b)ntIrBloco(b.p,b.b);else{if(NP)ntPeekDesmonta(true);ntPainelAbre(b.p)}return true;
        },   // 1.79.1: link para página abre como página normal (com Voltar/Avançar); Ctrl/Shift/meio = nova aba; 1.93.3: segurar no cartão foca o cursor para editar
        copy:(v,e)=>{ntLazySel(c);return ntCopiaRica(c,e,false)||ntCopiaSemMarcador(c,v,e,false)},cut:(v,e)=>{ntLazySel(c);return ntCopiaRica(c,e,true)||ntCopiaSemMarcador(c,v,e,true)},dragstart:()=>{ntLazySel(c);return false},
        dblclick:(v,e)=>{   // 1.80: duplo clique na imagem abre o visualizador com todas as imagens da página e legenda do toggle
          const img=e.target.closest?.('img.nt-img');if(!img||typeof zoom!=='function')return false;
          e.preventDefault();
          const u=img.currentSrc||img.src;
          let lista=[];let idx=0;
          try{
            lista=ntImgsPagina(c);const nome=img.closest('.nt-img-wrap')?.dataset?.img||'';
            idx=lista.findIndex(x=>(nome&&x.nome===nome)||x.src===u);
          }catch(x){lista=[]}
          zoom(u,lista.length?lista:null,idx>=0?idx:0);return true}},
      handleDrop:(v,e,slice,moved)=>{
        if(NT_DRAG_BLOCO||ntEhDragExternoRadio(e)){
          e.preventDefault();e.stopPropagation();
          ntExecutaDropEditor(c,e);
          return true;
        }
        const arq=!moved&&[...(e.dataTransfer?.files||[])].find(f=>/^image\//.test(f.type));if(!arq)return false;
        e.preventDefault();ntInsereImagem(arq,v.posAtCoords({left:e.clientX,top:e.clientY})?.pos,c);return true},
      handleClick:(v,pos,e)=>{const lb=e.target.closest?.('.nt-lemb');if(lb){ntLembreteEdita(c,lb,v.posAtDOM(lb,0));return true}if((e.ctrlKey||e.metaKey)&&e.target.closest?.('a[href]')){window.open(e.target.closest('a').href,'_blank','noopener');return true}return false}}});
  const agenda=()=>{
    clearTimeout(c.timer);
    if(c.idleId&&typeof cancelIdleCallback==='function')cancelIdleCallback(c.idleId);
    c.idleId=0;
    c.timer=setTimeout(()=>{
      c.timer=0;
      const roda=()=>{c.idleId=0;if(c.ed&&c.sujo)aoMudar()};
      if(typeof requestIdleCallback==='function')c.idleId=requestIdleCallback(roda,{timeout:500});
      else roda();
    },800);
  };
  c.ed.on('update',({transaction:t})=>{if(t.getMeta('ntRemoto'))return;ntSoltaAltura(c);c.sujo=true;agenda();if(c===NT){clearTimeout(c._tocT);c._tocT=setTimeout(()=>{c._tocT=0;ntTocAtualiza(NT)},400)}});
  c.ed.on('transaction',({transaction:t})=>{if(c.posImg!=null)c.posImg=t.mapping.map(c.posImg);if(c.buscaEl)ntBuscaPinta(c)});
  for(const ev of ['selectionUpdate','update','focus','blur'])c.ed.on(ev,()=>{
    clearTimeout(c._barraT);
    c._barraT=setTimeout(()=>{if(!c.ed)return;ntBarraPinta(c);if(ev==='selectionUpdate'&&!c._imgArrastando&&matchMedia('(pointer:coarse)').matches)c.alcaMostra?.(ntBlocoEm(c.ed.state.doc,c.ed.state.selection.from))},ev==='blur'?150:0);
  });
  c.el.addEventListener('keydown',e=>{if(e.key==='Tab')e.stopPropagation()});   // depois do ProseMirror: Tab não troca de aba
  ntAlca(c);ntTabelaBarra(c);
}
function ntProgramaResto(c,resto,ultIniId){
  const pid=(c._progId=(c._progId||0)+1);
  c._progResto=resto.slice();
  let primeiro=true;
  const insere=lote=>{
    if(!c.ed||!lote.length)return;
    const sch=c.ed.state.schema,nos=ntLazyBlocos(c,lote).map(b=>sch.nodeFromJSON(b.conteudo));
    const tr=c.ed.state.tr,doc=tr.doc,fim=doc.content.size,ult=doc.lastChild;
    if(primeiro&&ult&&ult.type.name==='paragraph'&&!ult.content.size&&ult.attrs?.id!==ultIniId)tr.replaceWith(fim-ult.nodeSize,fim,nos);
    else tr.insert(fim,nos);
    primeiro=false;
    tr.setMeta('addToHistory',false).setMeta('ntRemoto',true);
    c.ed.view.dispatch(tr);
    c.shown=(c.shown||[]).concat(lote);
  };
  c._progFlush=()=>{
    c._progId++;
    if(c._progResto?.length)insere(c._progResto.splice(0));
    c._progFlush=null;
  };
  const step=()=>{
    if(!c.ed||c._progId!==pid||!c._progResto?.length){c._progFlush=null;return}
    insere(c._progResto.splice(0,NT_PROG_LOTE));
    if(c._progResto.length)(typeof requestAnimationFrame==='function'?requestAnimationFrame:setTimeout)(step,0);
    else c._progFlush=null;
  };
  (typeof requestAnimationFrame==='function'?requestAnimationFrame:setTimeout)(step,0);
}
function ntCria(){
  const lista=NT.paginaDados?.doc?.blocos,v=ntValidos(lista);
  if(v.corrompido||v.ruins.length){ntFalha();return false}
  const prog=v.bons.length>NT_PROG_LIM,ini=prog?v.bons.slice(0,NT_PROG_LOTE):v.bons;
  ntLazyDecide(NT,v.bons);NT.shown=ini.slice();ntEditor(NT,ini,ntSalvaDoc);ntBarra(NT);ntBarraPinta(NT);
  if(prog)ntProgramaResto(NT,v.bons.slice(NT_PROG_LOTE),ini.at(-1)?.id);
  return true;
}
function ntFalha(){
  const raiz=document.getElementById('nt_raiz');if(raiz)raiz.innerHTML='<p>Não foi possível abrir este documento. A versão salva foi preservada. Use Versões no menu da página para recuperar.</p>';
}
// Aplica no editor do contexto `c` SÓ os blocos de topo que mudaram (transação do ProseMirror, fora do histórico do Ctrl+Z): cursor, seleção e o
// que está sendo digitado nos outros blocos não são tocados. Nunca setContent no documento inteiro.
function ntAplicaNoEditor(c,alvo,local=false){   // local: restauração do histórico = edição nova (entra no Ctrl+Z e é salva pela fila normal)
  const ed=c.ed,usaLazy=!local&&!!c.lazyOn,nos=new Map();
  if(!usaLazy)ntLazyTudo(c);
  const shownMap=usaLazy?new Map((c.shown||[]).map(b=>[b.id,b])):null;
  const lazyDel=new Set(),lazyAdd=new Map(),vistosStage=usaLazy?new Set(c._lazyVistos||[]):null;
  const coletaIds=n=>{if(!n||typeof n!=='object')return;if(n.type==='details'&&n.attrs?.id){lazyDel.add(n.attrs.id);vistosStage.delete(n.attrs.id)}if(Array.isArray(n.content))for(const f of n.content)coletaIds(f)};
  const stageCtx=usaLazy?{...c,lazy:lazyAdd,_lazyVistos:vistosStage}:null;
  const topoDoc=new Map();
  if(usaLazy)ed.state.doc.forEach((n,pos)=>{if(n.attrs?.id)topoDoc.set(n.attrs.id,{n,pos})});
  for(const b of alvo)try{
    if(usaLazy){
      const ant=shownMap.get(b.id);
      if(ant&&topoDoc.has(b.id)&&ntIgual(ant.conteudo,b.conteudo)){nos.set(b.id,null);continue}
      if(ant)coletaIds(ant.conteudo);
      const podado=ntLazyPoda(stageCtx,b.conteudo,vistosStage);
      const n=ed.state.schema.nodeFromJSON(podado);n.check();nos.set(b.id,n);
    }else{
      const n=ed.state.schema.nodeFromJSON(b.conteudo);n.check();nos.set(b.id,n);
    }
  }catch(e){}   // documento validado antes de abrir
  if(nos.size!==alvo.length)throw Error('Documento inválido');
  if(usaLazy){
    for(const id of lazyDel){c.lazy?.delete(id);c._lazyLimbo?.delete(id);c._lazyVistos?.delete(id)}
    for(const [id,val] of lazyAdd){c.lazy?.set(id,val);c._lazyLimbo?.delete(id)}
    c._lazyVistos=vistosStage;
  }
  if(!alvo.length){if(usaLazy){c.lazy?.clear();c._lazyLimbo?.clear()}ed.view.dispatch(ed.state.tr.replaceWith(0,ed.state.doc.content.size,ed.state.schema.nodes.paragraph.create()).setMeta('ntRemoto',!local).setMeta('addToHistory',local));return;}
  // 2.13.5: guarda o cursor (bloco de topo + distância) para não pular para o toggle de cima quando a sincronização troca o bloco (ex.: logo depois de colar)
  const sel0=ed.state.selection,fixo=!local&&sel0.empty&&sel0.$head.depth>=1?{id:sel0.$head.node(1).attrs.id,off:sel0.$head.pos-sel0.$head.before(1)}:null;
  const ids=new Set(alvo.map(b=>b.id)),tr=ed.state.tr,topo=()=>{const a=[];tr.doc.forEach((n,pos)=>a.push({id:n.attrs.id,n,pos}));return a};
  let p=0;
  for(const b of alvo){
    const cur=topo(),no=nos.get(b.id);
    while(cur[p]&&!ids.has(cur[p].id))p++;   // os que sumiram são apagados no fim
    const at=cur[p];
    if(at&&at.id===b.id){if(no&&!at.n.eq(no))tr.replaceWith(at.pos,at.pos+at.n.nodeSize,no);p++;continue}
    const j=cur.findIndex((x,i)=>i>p&&x.id===b.id);
    if(j>=0){const movido=no||cur[j].n;tr.delete(cur[j].pos,cur[j].pos+cur[j].n.nodeSize);tr.insert(at?at.pos:tr.doc.content.size,movido);p++;continue}   // o bloco veio de mais adiante (mudou de lugar)
    if(no)tr.insert(at?at.pos:tr.doc.content.size,no);p++;
  }
  const apagaLazyNo=n=>{if(!n||typeof n!=='object')return;if(n.type==='details'&&n.attrs?.id){c.lazy?.delete(n.attrs.id);c._lazyLimbo?.delete(n.attrs.id);c._lazyVistos?.delete(n.attrs.id)}if(Array.isArray(n.content))for(const f of n.content)apagaLazyNo(f)};
  for(const x of topo().reverse())if(!ids.has(x.id)){if(usaLazy&&shownMap.has(x.id))apagaLazyNo(shownMap.get(x.id).conteudo);tr.delete(x.pos,x.pos+x.n.nodeSize)}
  if(fixo?.id&&tr.docChanged){let alvoPos=null;tr.doc.forEach((n,pos)=>{if(alvoPos==null&&n.attrs.id===fixo.id)alvoPos=Math.min(pos+fixo.off,pos+n.nodeSize-1)});
    if(alvoPos!=null&&tr.selection.head!==alvoPos)try{tr.setSelection(TT.pm.state.TextSelection.near(tr.doc.resolve(alvoPos),-1))}catch(e){}}
  if(tr.docChanged)ed.view.dispatch(local?tr:tr.setMeta('addToHistory',false).setMeta('ntRemoto',true));
}
async function ntSincroniza(){
  ntLateralPinta();ntPeekSincroniza();
  if(NT.atlas&&NT._atlasMod?.atualizarAtlasVivo)NT._atlasMod.atualizarAtlasVivo();
  if(!NT.pagina||NT.carregando)return;
  const id=NT.pagina;
  try{const p=await SyncNotas.abrirPagina(id);if(NT.pagina!==id||NT.sujo)return;
    NT.paginaDados=p;ntAplicaLargura();
    if(NT._progFlush)NT._progFlush();
    if(NT.ed&&!ntIgual(p.doc.blocos,NT.shown)){const v=ntValidos(p.doc.blocos);if(v.ruins.length||v.corrompido)return;ntAplicaNoEditor(NT,p.doc.blocos);NT.shown=p.doc.blocos}
    const titulo=document.getElementById('nt_titulo');if(titulo&&document.activeElement!==titulo){titulo.value=p.titulo||'';ntTituloAuto(titulo)}
  }catch(e){NT.erro=e.message}
}
async function ntMonta(){
  const raiz=document.getElementById('nt_raiz');if(!raiz||!SM.d)return;
  ntTituloAuto(document.getElementById('nt_titulo'));
  const h=document.querySelector('header');if(h)raiz.closest('.nt')?.style.setProperty('--nt-top',Math.round(h.getBoundingClientRect().height)+'px');
  if(NT.prel)return;
  if(NT.laudos){ntLaudosMonta();return}
  if(NT.atlas){ntAtlasMonta();return}
  if(!window.TT)return;
  if(!NT.pagina){let id=NTA;try{id||=localStorage.getItem('bcbr_ultima_pagina')}catch(e){}await ntPainelAbre(id||'notas',id===NTA?NTB:'');return}
  if(NT.carregando){raiz.textContent='Carregando página…';return}
  if(NT.erro){raiz.textContent=NT.erro;return}
  if(!NT.ed&&!ntCria())return;
  if(NT.el.parentNode!==raiz){raiz.replaceChildren();raiz.appendChild(NT.el)}
  const slot=document.getElementById('nt_barra');if(slot&&NT.barra)slot.replaceChildren(NT.barra);
  if(NT.focoTitulo){NT.focoTitulo=false;document.getElementById('nt_titulo')?.focus()}
  else if(NT.eraFoco){NT.eraFoco=false;NT.ed.commands.focus(null,{scrollIntoView:false})}
  ntDrenaImgsPendentes();ntPreImgs(NT);ntPreVizinhas();ntTocAtualiza(NT);
}
// Botão + e Alt+A: novo toggle no topo da página (ou da página aberta no painel), já com o cursor no título.
function ntAbre(){
  const c=NP?.ed?NP:NT;if(!c.ed)return;
  c.ed.chain().insertContentAt(0,{type:'details',content:[{type:'detailsSummary'},{type:'detailsContent',content:[{type:'paragraph'}]}]}).setTextSelection(2).focus().run();
  window.scrollTo({top:0});
}
// 1.52.0: botão no FIM da página de um resumo ligado (resumos/indice.json), fora do editor Tiptap (não entra no conteúdo nem é salvo na página).
function ntResumoBtn(){
  const r=NT.pagina&&(window.RESUMOS_IDX||[]).find(x=>x.pagina===NT.pagina);if(!r)return '';
  const tag=norm('Resumo: '+r.titulo),A=fcAtivos().filter(c=>cTags(c).some(t=>norm(t)===tag));if(!A.length)return '';
  const now=Date.now(),hj=A.filter(c=>{const s=fcs[c.id];return !s||s[2]===0||s[3]<=now}).length;
  const b=(cfg.fcBlocos||[]).find(x=>x.rs===r.pagina&&!x.fim);
  const feitas=b?b.ids.filter(id=>b.resp?.[id]).length:0;
  return `<div class="nt-rs"><button type="button" class="b s" onclick="ntResumoFc('${esc(r.pagina)}')">${NT_SVG.cards} Flashcards deste resumo (${A.length})${hj?` · ${hj} para hoje`:''}${b?` · ${feitas}/${b.ids.length} no bloco`:''}</button></div>`;
}
// Retoma o bloco salvo deste resumo (ou abre resumo se terminado) ou inicia com pendentes de hoje; nada pendente → aba Flashcards com a tag marcada.
function ntResumoFc(id){if(typeof fcAbreResumo==='function'&&fcAbreResumo(id))return}
function ntTrilhaAncestrais(){
  if(!NT.pagina||NT.prel||NT.laudos||NT.atlas)return [];
  const atual=NT.paginaDados||pgAcharMeta(NT.pagina);
  if(!atual?.oculta)return [];
  const res=[],vistos=new Set([atual.id]);
  let cur=atual;
  while(cur){
    const maeId=cur?.origem?.mae||ntMemPega(cur?.id)?.origem?.mae;
    if(!maeId||vistos.has(maeId))break;vistos.add(maeId);
    const m=pgAcharMeta(maeId)||ntMemPega(maeId);if(!m)break;
    res.unshift(m);
    if(!m.oculta)break;
    cur=m;
  }
  if(!res.length){
    const pasta=atual.pasta||'';
    for(let i=NTN.pilha.length-1;i>=0;i--){
      const pid=NTN.pilha[i].pagina;if(vistos.has(pid))continue;vistos.add(pid);
      const m=pgAcharMeta(pid);if(!m||(m.pasta||'')!==pasta)break;
      res.unshift(m);
      if(!m.oculta)break;
    }
  }
  return res.slice(-5);
}
function ntTrilhaHtml(){
  const ancs=ntTrilhaAncestrais();
  if(!ancs.length)return '';
  const linhas=ancs.map((m,i)=>{
    const t=m.titulo||'Sem título';
    let idx=-1;for(let j=NTN.pilha.length-1;j>=0;j--)if(NTN.pilha[j].pagina===m.id){idx=j;break}
    const acao=idx>=0?`ntVoltarPara(${idx})`:`ntPainelAbre('${esc(m.id)}')`;
    const bt=`<button type="button" class="nt-trilha-bt" data-pg="${esc(m.id)}" onclick="${acao}" title="Ir para ${esc(t)}">${i>0?'<span class="nt-trilha-sep" aria-hidden="true">↳</span>':''}<span>${esc(t)}</span></button>`;
    return `<div class="nt-trilha-lin" data-lv="${i}" style="--lv:${i}">${bt}</div>`;
  });
  return `<nav class="nt-trilha" aria-label="Caminho de páginas">${linhas.join('')}</nav>`;
}
function ntNavLatHtml(){
  const esp=NT.prel||NT.laudos||NT.atlas;
  if(!NTN.pilha.length&&(esp||!NTN.fut.length))return '';
  const titAnt=pgAcharMeta(NTN.pilha.at(-1)?.pagina)?.titulo||'a página anterior';
  const volta=NTN.pilha.length?(esp?`<button type="button" class="nt-volta-ic nt-volta-esp" id="nt_volta" onclick="ntVoltarClique()" title="Voltar para ${esc(titAnt)} (Alt+←)" aria-label="Voltar para ${esc(titAnt)}">← Voltar</button>`:`<button type="button" class="nt-volta-ic" id="nt_volta" onclick="ntVoltarClique()" title="Voltar para ${esc(titAnt)} (Alt+←)" aria-label="Voltar para a página anterior">←</button>`):'<span class="nt-volta-sp" aria-hidden="true"></span>';
  const avanca=!esp&&NTN.fut.length?'<button type="button" class="nt-volta-ic" id="nt_avanca" onclick="ntAvancarClique()" title="Avançar (Alt+→)" aria-label="Avançar">→</button>':'<span class="nt-volta-sp" aria-hidden="true"></span>';
  return `<div class="nt-nav-lat">${volta}${avanca}</div>`;
}
// ===== Sumário (TOC) lateral direito no PC =====
function ntTocOff(){try{return localStorage.getItem(NT_TOC_LS)==='1'}catch(e){return false}}
function ntTocAlterna(){
  const off=!ntTocOff();try{localStorage.setItem(NT_TOC_LS,off?'1':'0')}catch(e){}
  const el=document.getElementById('nt_toc');if(el){el.classList.toggle('off',off);el.querySelector('.nt-toc-bt')?.setAttribute('aria-expanded',String(!off))}
}
function ntTocItens(c=NT){
  const heads=[],tgls=[],txtJson=n=>!n?'':(n.text||'')+(n.content||[]).map(txtJson).join('');
  if(c?.ed?.state?.doc){
    c.ed.state.doc.forEach(n=>{
      const id=n.attrs?.id||'';if(!id)return;
      if(n.type.name==='heading'&&n.attrs.level<=3&&heads.length<40){
        const t=n.textContent.trim();if(t)heads.push({id,t,lv:n.attrs.level});
      }else if(n.type.name==='details'&&tgls.length<40){
        const t=(n.firstChild?.textContent||'').trim();if(t&&t.toLowerCase()!=='aparece em')tgls.push({id,t,lv:2});
      }
    });
  }else if(Array.isArray(c?.paginaDados?.doc?.blocos)){
    for(const b of c.paginaDados.doc.blocos){
      const n=b?.conteudo,id=b?.id||n?.attrs?.id||'';if(!n||!id)continue;
      if(n.type==='heading'&&(n.attrs?.level||1)<=3&&heads.length<40){
        const t=txtJson(n).trim();if(t)heads.push({id,t,lv:n.attrs?.level||1});
      }else if(n.type==='details'&&tgls.length<40){
        const sm=(n.content||[]).find(x=>x.type==='detailsSummary'),t=txtJson(sm).trim();
        if(t&&t.toLowerCase()!=='aparece em')tgls.push({id,t,lv:2});
      }
    }
  }
  return heads.length?heads:tgls;
}
function ntTocListaHtml(itens){
  return itens.map(x=>`<button type="button" class="nt-toc-it lv${x.lv}" data-toc-id="${esc(x.id)}" title="${esc(x.t)}">${esc(x.t)}</button>`).join('');
}
const NT_TOC_MIN=3;
const NT_TOC_CHEV='<svg class="nt-toc-ch" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.2L6 7.8L9.5 4.2"/></svg>';
function ntTocHtml(c=NT){
  const itens=ntTocItens(c);if(itens.length<NT_TOC_MIN)return '';
  const off=ntTocOff();
  return `<aside class="nt-toc${off?' off':''}" id="nt_toc" aria-label="Sumário"><button type="button" class="nt-toc-bt" onclick="ntTocAlterna()" aria-expanded="${!off}" title="Mostrar ou esconder sumário">${NT_TOC_CHEV}<span>Sumário</span></button><nav class="nt-toc-l">${ntTocListaHtml(itens)}</nav></aside>`;
}
function ntTocIr(id){
  if(NT.lazy?.has(id))ntLazyExp(NT,{id,raso:true});
  const el=NT.el?[...NT.el.querySelectorAll('[data-id]')].find(x=>x.dataset.id===id):null;
  if(!el)return;
  if(el.matches?.('[data-type="details"]')&&!el.classList.contains('is-open')){
    ntPoeAberto(el,true);ntAbertoSalva(id,true);
  }
  const red=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion:reduce)').matches;
  el.scrollIntoView({behavior:red?'auto':'smooth',block:'start'});
  document.querySelectorAll('#nt_toc .nt-toc-it').forEach(b=>b.classList.toggle('on',b.dataset.tocId===id));
}
let ntTocObs=null,ntTocScr=null;
function ntTocAtualiza(c=NT){
  if(typeof document==='undefined'||c!==NT)return;
  const wrap=document.querySelector('.nt-conteudo-wrap');if(!wrap)return;
  const itens=ntTocItens(c);
  let toc=document.getElementById('nt_toc');
  if(itens.length<NT_TOC_MIN){toc?.remove();if(ntTocObs){ntTocObs.disconnect();ntTocObs=null}if(ntTocScr){window.removeEventListener('scroll',ntTocScr);ntTocScr=null}return}
  if(!toc){wrap.insertAdjacentHTML('beforeend',ntTocHtml(c));toc=document.getElementById('nt_toc')}
  else{const nav=toc.querySelector('.nt-toc-l');if(nav)nav.innerHTML=ntTocListaHtml(itens)}
  if(toc&&!toc._ligado){
    toc._ligado=true;
    toc.addEventListener('click',e=>{const b=e.target.closest('[data-toc-id]');if(b)ntTocIr(b.dataset.tocId)});
  }
  if(ntTocObs){ntTocObs.disconnect();ntTocObs=null}
  if(ntTocScr){window.removeEventListener('scroll',ntTocScr);ntTocScr=null}
  const els=itens.map(x=>NT.el?[...NT.el.querySelectorAll('[data-id]')].find(e=>e.dataset.id===x.id):null).filter(Boolean);
  if(!els.length)return;
  const marca=id=>document.querySelectorAll('#nt_toc .nt-toc-it').forEach(b=>b.classList.toggle('on',b.dataset.tocId===id));
  if(typeof IntersectionObserver==='function'){
    ntTocObs=new IntersectionObserver(es=>{
      const vis=es.filter(e=>e.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top);
      if(vis[0]?.target?.dataset?.id)marca(vis[0].target.dataset.id);
    },{rootMargin:'-80px 0px -65% 0px',threshold:0});
    els.forEach(e=>ntTocObs.observe(e));
  }else{
    let q=0;ntTocScr=()=>{if(q)return;q=requestAnimationFrame(()=>{q=0;let at=els[0];for(const e of els)if(e.getBoundingClientRect().top<=140)at=e;if(at?.dataset?.id)marca(at.dataset.id)})};
    window.addEventListener('scroll',ntTocScr,{passive:true});
  }
}
const ntTextoNo=n=>!n?'':(n.text||'')+(n.content||[]).map(ntTextoNo).join('');
const ntEhApareceEm=n=>n?.type==='details'&&ntTextoNo((n.content||[]).find(c=>c.type==='detailsSummary')).trim().toLowerCase()==='aparece em';
const ntApareceBloco=()=>((NT.paginaDados?.doc?.blocos||[]).find(b=>ntEhApareceEm(b?.conteudo))?.conteudo)||null;
let ntApareceFecha=null;
function ntApareceRender(no){
  if(!no)return '';
  if(no.type==='text'){const lk=(no.marks||[]).find(m=>m.type==='link'&&m.attrs?.href);const t=esc(no.text||'');return lk?`<a href="${esc(lk.attrs.href)}">${t}</a>`:t}
  const inner=(no.content||[]).map(ntApareceRender).join('');
  if(no.type==='bulletList')return `<ul>${inner}</ul>`;
  if(no.type==='listItem')return `<li>${inner}</li>`;
  if(no.type==='paragraph')return `<span>${inner}</span>`;
  return inner;
}
function ntApareceToggle(ev){
  ev?.stopPropagation?.();
  if(ntApareceFecha){ntApareceFecha();return}
  const bt=document.getElementById('nt_aparece_bt'),blk=ntApareceBloco();if(!bt||!blk)return;
  const cont=(blk.content||[]).find(c=>c.type==='detailsContent');if(!cont)return;
  const pop=document.createElement('div');pop.className='nt-aparece-pop';pop.setAttribute('role','dialog');pop.setAttribute('aria-label','Aparece em');
  pop.innerHTML='<div class="nt-aparece-pop-t">Aparece em</div>'+ntApareceRender(cont);
  document.body.appendChild(pop);bt.setAttribute('aria-expanded','true');
  const r=bt.getBoundingClientRect();
  pop.style.left=Math.max(8,Math.min(r.left,innerWidth-pop.offsetWidth-8))+'px';
  pop.style.top=Math.max(8,Math.min(r.bottom+6,innerHeight-pop.offsetHeight-8))+'px';
  const fecha=()=>{pop.remove();bt.setAttribute('aria-expanded','false');document.removeEventListener('pointerdown',fora,true);document.removeEventListener('keydown',tecla,true);ntApareceFecha=null};ntApareceFecha=fecha;
  const fora=e=>{if(!pop.contains(e.target)&&!bt.contains(e.target))fecha()},tecla=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();fecha()}};
  document.addEventListener('pointerdown',fora,true);document.addEventListener('keydown',tecla,true);
  pop.onclick=e=>{const a=e.target.closest?.('a[href]');if(!a)return;const b=ntBlocoHref(a.getAttribute('href'));if(!b)return;e.preventDefault();fecha();if(b.b)ntIrBloco(b.p,b.b);else ntPainelAbre(b.p)};
}
function ntApareceBtnHtml(){
  if(NT.prel||NT.laudos||NT.atlas||!ntApareceBloco())return '';
  return '<div class="nt-aparece-wrap"><button type="button" class="nt-aparece-bt" id="nt_aparece_bt" onclick="ntApareceToggle(event)" aria-expanded="false" aria-haspopup="true" title="Ver onde esta doença aparece no Atlas"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 4h4M3 8h3m1 0h6M3 12h3m1 0h6M5 4v8" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg><span>Aparece em</span></button></div>';
}
function ntAtualizaCabecalho(){
  ntApareceFecha?.();
  const wrap=document.querySelector('.nt-titulo-wrap'),tit=document.getElementById('nt_titulo'),conteudo=document.querySelector('.nt-conteudo');
  if(!wrap||!tit||!conteudo)return false;
  const aplica=()=>{
    const trilha=ntTrilhaHtml(),nav=ntNavLatHtml();
    let lat=wrap.querySelector('.nt-lat-trilha');
    if(trilha||nav){
      if(!lat){lat=document.createElement('div');lat.className='nt-lat-trilha';wrap.prepend(lat)}
      lat.innerHTML=trilha+nav;
    }else lat?.remove();
    wrap.querySelector('.nt-aparece-wrap')?.remove();
    const ap=ntApareceBtnHtml();if(ap)wrap.insertAdjacentHTML('beforeend',ap);
    tit.value=NT.paginaDados?.titulo||'';ntTituloAuto(tit);
    const main=conteudo.querySelector('.nt-conteudo-main')||conteudo;
    main.querySelector('.nt-rs')?.remove();
    const rs=ntResumoBtn();if(rs)main.insertAdjacentHTML('beforeend',rs);
    ntAplicaLargura();
    document.getElementById('nt_inicio')?.classList.toggle('on',NT.pagina==='notas');
    document.getElementById('nt_inicio')?.setAttribute('aria-pressed',String(NT.pagina==='notas'));
    document.querySelectorAll('#nt_lat .nt-pg-it').forEach(el=>el.classList.toggle('on',el.dataset.pg===NT.pagina));
  };
  const usouVT=!!(document.startViewTransition&&!matchMedia?.('(prefers-reduced-motion:reduce)').matches);
  if(usouVT)ntTransicaoPagina(aplica);else{aplica();conteudo.classList.remove('nt-troca');void conteudo.offsetWidth;conteudo.classList.add('nt-troca')}
  return true;
}
function vNotas(){
  if(!SM.d)return '<div class="card"><p class="mut">As notas ainda não estão disponíveis neste aparelho. Tente novamente com conexão.</p></div>';
  NT.eraFoco=!!NT.ed&&!!NT.el&&NT.el.contains(document.activeElement);   // a aba é redesenhada: devolve o foco ao editor
  setTimeout(ntMonta,0);
  const lat=ntLateralAberta(),trilha=ntTrilhaHtml(),navHtml=ntNavLatHtml(),latTrilha=(trilha||navHtml)?`<div class="nt-lat-trilha">${trilha}${navHtml}</div>`:'';
  const navEsp=(NT.laudos||NT.atlas||NT.prel)&&NTN.pilha.length?navHtml:'';
  return `<div class="nt${NT.fmt?' nt-fmt-on':''}${NT.prel?' prel':''}${NT.laudos?' laudos':''}${NT.atlas?' atlas-vivo':''}${ntPaginaLarga()?' larga':''}${ntPaginaAtlas()?' atlas':''}"><div class="nt-topo"><button type="button" class="b s nt-lat-bt" id="nt_lat_bt" onclick="ntLateralAlterna()" title="Passe o mouse para ver a lista de páginas; clique para fixar ou soltar" aria-label="Páginas" aria-expanded="${lat}">☰</button><button type="button" class="nt-inicio${NT.pagina==='notas'?' on':''}" id="nt_inicio" onclick="ntPainelAbre('notas')" aria-pressed="${NT.pagina==='notas'}">Notas</button><button type="button" class="b s nt-aa-bt" id="nt_aa_bt" aria-label="Formatação" title="Mostrar/esconder a barra de formatação" aria-pressed="${!!NT.fmt}" onclick="ntFmtAlterna()">Aa</button><div class="nt-barra-slot" id="nt_barra"></div><button type="button" class="b s nt-busca-bt" aria-label="Buscar" title="Buscar" onclick="bgAbre()"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg></button><button type="button" class="b s nt-pg-opcoes" aria-label="Opções da página" onclick="const r=this.getBoundingClientRect();ntPaginaMenu(NT.pagina,event.clientX||r.right-180,event.clientY||r.bottom+4)">⋯</button><button type="button" class="b s nt-aba-bt" id="nt_aba_bt" onclick="ntAbaAbre(NT.laudos?NT_LAUDOS:NT.prel?NT_PREL:NT.atlas?NT_ATLAS:NT.pagina||'notas')" title="Abrir as Notas em outra aba do navegador" aria-label="Abrir as Notas em nova aba">${NT_SVG.ext}</button></div>${SM.erro?'<p class="sm-err">Alterações salvas neste aparelho; sincronização pendente.</p>':''}<div class="nt-corpo${lat?'':' lat-off'}" style="--nt-lat-w:${ntLatW()}px"><aside class="nt-lat" id="nt_lat" aria-label="Páginas">${ntLateralHtml()}</aside><div class="nt-lat-rz" id="nt_lat_rz" role="separator" aria-orientation="vertical" aria-label="Largura da barra de páginas" title="Arraste para mudar a largura (duplo clique volta ao padrão)"></div><div class="nt-lat-fundo" onclick="ntLateralAlterna()"></div><div class="nt-conteudo">${NT.laudos?`${navEsp}<div id="nt_raiz" class="nt-laudos-raiz"><div class="card"><p class="mut">Carregando Banco de Laudos…</p></div></div>`:NT.atlas?`${navEsp}<div id="nt_raiz" class="nt-atlas-raiz"><div class="card"><p class="mut">Carregando Atlas…</p></div></div>`:NT.prel?`${navEsp}<div id="nt_raiz" class="nt-prel-raiz">${vPreliminares()}</div>`:`<div class="nt-conteudo-wrap"><div class="nt-conteudo-main"><div class="nt-titulo-wrap">${latTrilha}<textarea id="nt_titulo" class="nt-pagina-titulo" rows="1" aria-label="Título da página" placeholder="Sem título" maxlength="200" oninput="ntTituloAuto(this);ntTituloSalva()" onkeydown="if(event.key==='Enter'){event.preventDefault();NT.ed?.commands.focus()}">${esc(NT.paginaDados?.titulo||'')}</textarea>${ntApareceBtnHtml()}</div><div id="nt_raiz"></div>${ntResumoBtn()}</div>${ntTocHtml(NT)}</div>`}</div></div></div>`;
}

// ===== Páginas (1.41): bloco-link, dados, painel flutuante, barra lateral =====
// Bloco-link para uma página (comando "/Página"): clicar abre o painel. Apagar o bloco NÃO apaga a página.
function ntPlinkTexto(el){const p=pgAchar(el.dataset.pagina);el.classList.toggle('sem',!p);el.textContent=(p?(p.titulo||'Sem título'):'Página excluída')}
const ntPaginaLinks=()=>{for(const c of [NT,NP])c?.el?.querySelectorAll('.nt-plink').forEach(ntPlinkTexto)};   // (pelo editor, não pelo document: a aba é redesenhada e o editor fica solto por instantes)
function ntPaginaLink(){
  return TT.Node.create({name:'paginaLink',group:'block',atom:true,selectable:true,
    addAttributes(){return {pagina:{default:null,parseHTML:el=>el.getAttribute('data-pagina'),renderHTML:a=>({'data-pagina':a.pagina})}}},
    parseHTML(){return [{tag:'div[data-type="pagina-link"]'}]},
    renderHTML({HTMLAttributes}){return ['div',TT.mergeAttributes(HTMLAttributes,{'data-type':'pagina-link'})]},
    addNodeView(){return ({node})=>{
      const dom=document.createElement('div');dom.className='nt-plink';dom.contentEditable='false';dom.setAttribute('role','button');dom.title='Clique para abrir; clique e segure para editar o título';
      let atual=node,hold=null,editando=false;
      const pinta=()=>{if(editando)return;dom.dataset.pagina=atual.attrs.pagina||'';ntPlinkTexto(dom)};pinta();
      const abre=(e,aba)=>{e.preventDefault();const p=pgAchar(atual.attrs.pagina);if(!p){toast('Esta página foi excluída.');return}if(aba)ntAbaAbre(p.id);else{if(NP)ntPeekDesmonta(true);ntPainelAbre(p.id)}};   // 1.79.1: clique abre como página normal (com Voltar/Avançar); Ctrl/Cmd/Shift/meio abrem em aba
      const iniciarEdicao=()=>{
        if(editando)return;
        const p=pgAchar(atual.attrs.pagina);if(!p)return;
        editando=true;dom.classList.add('editando');
        const inp=document.createElement('input');inp.type='text';inp.className='nt-plink-ed';inp.value=p.titulo||'';inp.maxLength=200;inp.setAttribute('aria-label','Editar título da página');
        const finalizar=salvar=>{
          if(!editando)return;
          editando=false;dom.classList.remove('editando');
          if(salvar){
            const novo=inp.value;
            pgMuda(l=>{const x=l.find(u=>u.id===atual.attrs.pagina);if(x&&x.titulo!==novo){x.titulo=novo;x.atualizado=ntAgora()}});
          }
          pinta();
        };
        inp.addEventListener('pointerdown',e=>e.stopPropagation());
        inp.addEventListener('mousedown',e=>e.stopPropagation());
        inp.addEventListener('pointerup',e=>e.stopPropagation());
        inp.addEventListener('mouseup',e=>e.stopPropagation());
        inp.addEventListener('click',e=>e.stopPropagation());
        inp.addEventListener('keydown',e=>{
          e.stopPropagation();
          if(e.key==='Enter'){e.preventDefault();finalizar(true)}
          else if(e.key==='Escape'){e.preventDefault();finalizar(false)}
        });
        inp.addEventListener('blur',()=>finalizar(true));
        dom.replaceChildren(inp);
        inp.focus();inp.setSelectionRange(inp.value.length,inp.value.length);
      };
      dom.addEventListener('mousedown',e=>{if(e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey)e.stopPropagation()});
      dom.addEventListener('mouseup',e=>{if(editando)e.stopPropagation()});
      dom.addEventListener('pointerdown',e=>{
        if(editando||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey)return;
        if(hold?.timer)clearTimeout(hold.timer);
        hold={t:Date.now(),x:e.clientX,y:e.clientY,segurou:false,timer:0};
        hold.timer=setTimeout(()=>{if(!hold)return;hold.timer=0;hold.segurou=true;iniciarEdicao()},NT_PG_HOLD_MS);
      });
      dom.addEventListener('pointermove',e=>{
        if(!hold)return;
        if(Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>NT_PG_MOVE_PX){
          if(hold.timer){clearTimeout(hold.timer);hold.timer=0}
          hold.segurou=true;
        }
      });
      dom.addEventListener('pointerup',()=>{if(hold?.timer){clearTimeout(hold.timer);hold.timer=0}});
      dom.addEventListener('pointercancel',()=>{if(hold?.timer)clearTimeout(hold.timer);hold=null});
      dom.addEventListener('click',e=>{
        if(editando)return;
        const h=hold;hold=null;if(h?.timer)clearTimeout(h.timer);
        if(h&&(h.segurou||Date.now()-h.t>=NT_PG_HOLD_MS)){e.preventDefault();return}
        abre(e,e.ctrlKey||e.metaKey||e.shiftKey);
      });
      dom.addEventListener('auxclick',e=>{if(e.button===1)abre(e,true)});
      return {dom,ignoreMutation:()=>true,update(n){if(n.type!==atual.type)return false;atual=n;if(!editando)pinta();return true}};
    }},
  });
}
// A interface só envia páginas alteradas ou patches de metadados. O módulo hidrata quando necessário.
function pgGrava(l,pastas){
  const antes=ntPaginas(),ids=new Set(l.map(p=>p.id));
  for(const p of l){const a=antes.find(x=>x.id===p.id);if(!ntIgual(p,a)){
    if(a&&'origem' in a&&!('origem' in p))p.origem=null;
    SyncNotas.salvarPagina(p);if(NT.pagina===p.id){NT.paginaDados={...NT.paginaDados,...p};if(p.origem===null)delete NT.paginaDados.origem}
    if(NP?.pagina===p.id&&NP.paginaDados){NP.paginaDados={...NP.paginaDados,...p};if(p.origem===null)delete NP.paginaDados.origem}
  }}
  for(const p of antes)if(!ids.has(p.id))SyncNotas.salvarPagina({id:p.id,excluida:true,atualizado:ntAgora()});
  if(pastas)ntPastasMuda(a=>a.splice(0,a.length,...pastas));
  ntLateralPinta();ntPaginaLinks();ntAplicaLargura();return true;
}
function pgMuda(fn){const l=JSON.parse(JSON.stringify(ntPaginas()));fn(l);return pgGrava(l)}
function ntPastasMuda(fn){
  if(!SM.d)return false;const l=JSON.parse(JSON.stringify(ntPastas()));fn(l);
  smMudar(d=>{d.notasPaginas={...d.notasPaginas,v:2,pastas:l}},'pastas');ntLateralPinta();return true;
}
function ntPastaForm(id,a){NT.pastaForm={id,a};ntLateralPinta();const i=document.querySelector('#nt_lat .nt-pt-titulo');i?.focus();i?.select()}
function ntPastaSalva(){
  const f=NT.pastaForm,titulo=document.querySelector('#nt_lat .nt-pt-titulo')?.value.trim();if(!f||!titulo)return;
  const agora=ntAgora();
  if(ntPastasMuda(l=>{if(f.id){const p=l.find(p=>p.id===f.id);if(p){p.titulo=titulo;p.atualizado=agora}}else{const novoId=ntNovoId().replace(/^b/,'f');l.push({id:novoId,titulo,ordem:Math.max(0,...l.map(p=>+p.ordem||0))+10,criado:agora,atualizado:agora});if(!(NT.pastasAbertas instanceof Set))ntPastasAbertasInit();NT.pastasAbertas.add(novoId)}}))NT.pastaForm=null;
  ntLateralPinta();
}
function ntPastaExclui(id){if(ntPastasMuda(l=>{const i=l.findIndex(p=>p.id===id);if(i>=0)l.splice(i,1)}))NT.pastaForm=null;ntLateralPinta()}
function ntPastaAlterna(id){if(!(NT.pastasAbertas instanceof Set))ntPastasAbertasInit();if(NT.pastasAbertas.has(id))NT.pastasAbertas.delete(id);else NT.pastasAbertas.add(id);ntLateralPinta()}
function ntPastasAbertasInit(){
  const norm=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  const l=ntPastas().find(p=>norm(p.titulo)==='laudos');
  // 2.10.1: no celular todas as pastas da lateral começam fechadas; 2.13.4: no computador o Atlas também começa fechado (Artur, 16/12/2026), só Laudos abre
  NT.pastasAbertas=matchMedia('(max-width:700px)').matches?new Set():new Set(l?[l.id]:[]);
  return NT.pastasAbertas;
}
// 2.13.4: o Atlas entra na ordem das pastas (posição guardada em notasPaginas.atlasOrdem; sem valor, fica no topo como antes)
const NT_AT_PT='atlas-vivo-pasta',ntAtlasOrdem=()=>{const o=Number(SM.d?.notasPaginas?.atlasOrdem);return Number.isFinite(o)?o:-1};
function ntPastaMove(id,ref,depois){
  let atlas=null;
  ntPastasMuda(l=>{const at={id:NT_AT_PT,ordem:ntAtlasOrdem()},todos=[...l,at],a=todos.find(p=>p.id===id);if(!a)return;const sec=todos.filter(p=>p.id!==id).sort(ntPgOrdem);let i=sec.findIndex(p=>p.id===ref);if(i<0)i=sec.length;else if(depois)i++;sec.splice(i,0,a);sec.forEach((p,n)=>{const o=(n+1)*10;if(p===at){atlas=o;return}if(p.ordem!==o){p.ordem=o;p.atualizado=ntAgora()}})});
  if(atlas!=null&&atlas!==ntAtlasOrdem()&&SM.d){smMudar(d=>{d.notasPaginas={...d.notasPaginas,atlasOrdem:atlas}},'pastas');ntLateralPinta()}
}
function ntPaginaPasta(id,pasta){
  if(pasta&&!ntPastas().some(p=>p.id===pasta))return false;
  return pgMuda(l=>{const p=l.find(p=>p.id===id);if(p){p.pasta=pasta;p.ordem=Math.max(0,...l.filter(x=>x.id!==id&&ntPastaDa(x)===pasta).map(x=>+x.ordem||0))+10;p.atualizado=ntAgora()}});
}
function ntPaginaMoverMenu(id){
  const p=pgAchar(id);if(!p)return;
  const ov=ntModal('nt-mover','<h3>Mover para…</h3><select aria-label="Pasta de destino"><option value="">Fora de pasta</option></select><button type="button" class="b">Mover</button>');
  const sel=ov.querySelector('select');for(const f of [...ntPastas()].sort(ntPgOrdem)){const o=document.createElement('option');o.value=f.id;o.textContent=f.titulo;sel.appendChild(o)}sel.value=ntPastaDa(p);
  ov.querySelector('button').onclick=()=>{if(ntPaginaPasta(id,sel.value))ntModalFecha(ov)};sel.focus();
}
const ntAgora=()=>new Date().toISOString();
function ntPaginaCria(opts={}){
  const {titulo='',oculta=false,pasta='',origem=null}=opts||{};
  const agora=ntAgora(),id=ntNovoId().replace(/^b/,'p'),bid=ntNovoId(),ordem=Math.max(0,...ntPaginas().map(p=>Number(p.ordem)||0))+10;
  const nova={id,titulo,fixada:false,pasta:pasta||'',ordem,criado:agora,atualizado:agora,doc:{v:1,blocos:[{id:bid,atualizado:agora,conteudo:{type:'paragraph',attrs:{id:bid}}}]}};
  if(oculta)nova.oculta=true;
  if(origem&&typeof origem==='object')nova.origem=origem;
  if(!pgMuda(l=>l.push(nova)))return null;
  return id;
}
function ntSubpaginaOpts(c,titulo=''){
  const pai=c?.paginaDados||pgAcharMeta(c?.pagina);
  const pasta=pai?ntPastaDa(pai):'';
  return {titulo,oculta:true,pasta,origem:c?.pagina?{mae:c.pagina}:null};
}
function ntInsereLinkPagina(c,selPos,pid,titulo){
  if(!c?.ed)return;
  const st=c.ed.state,doc=st.doc,pos=Math.min(Math.max(0,selPos),doc.content.size),$p=doc.resolve(pos);
  const noPg=st.schema.nodes.paginaLink;
  const emParVazio=noPg&&$p.parent.type.name==='paragraph'&&$p.parent.content.size===0&&$p.depth>=1;
  const pai=emParVazio?$p.node($p.depth-1):null,idx=emParVazio?$p.index($p.depth-1):0;
  if(emParVazio&&pai.canReplaceWith(idx,idx+1,noPg)){
    const ini=$p.before(),fim=ini+$p.parent.nodeSize,indent=$p.parent.attrs?.indent||null;
    const tr=st.tr.replaceWith(ini,fim,noPg.create({pagina:pid,...(indent?{indent}:{})}));
    c.ed.view.dispatch(tr.scrollIntoView());
    return;
  }
  c.ed.chain().focus().setTextSelection(pos).insertContent({type:'text',text:titulo||'Sem título',marks:[{type:'link',attrs:{href:'./?pagina='+pid}}]}).unsetMark('link').run();
}
function ntPaginaNova(){const id=ntPaginaCria();if(id){NT.focoTitulo=true;ntPainelAbre(id)}return id}   // botão "+ Nova página"
function ntPaginaNovaDoSlash(c){
  if(!c?.ed)return;
  const selPos=c.ed.state.selection.from;
  const id=ntPaginaCria(ntSubpaginaOpts(c,''));
  if(!id)return;
  ntInsereLinkPagina(c,selPos,id,'Sem título');
  ntSalvaDoc(c);
  NT.focoTitulo=true;
  if(c===NP)ntPeekAbre(id,[...NP.pilha,NP.pagina]);else ntPainelAbre(id);
}
function ntPaginaDoSlash(c){
  if(document.querySelector('.nt-qs')||!c?.ed)return;
  const selPos=c.ed.state.selection.from;
  const ov=ntModal('nt-frases nt-qs',`<div class="nt-modal-t"><b>Inserir atalho de página</b><button type="button" class="nt-x" aria-label="Fechar">${NT_SVG.x}</button></div><input type="text" class="nt-fr-q" placeholder="Buscar página ou digitar nome de nova…" aria-label="Buscar página" autocomplete="off"><div class="nt-fr-l" role="listbox"></div>`);
  const q=ov.querySelector('.nt-fr-q'),l=ov.querySelector('.nt-fr-l');let sel=0,it=[];
  const pastas=new Map(ntPastas().map(f=>[f.id,f.titulo]));
  const todas=()=>[...ntPaginas()].filter(p=>p.id!==c.pagina).sort((a,b)=>Number(!!b.fixada)-Number(!!a.fixada)||ntPgOrdem(a,b)).map(p=>({...p,pastaNome:pastas.get(ntPastaDa(p))||''}));
  const pinta=()=>{
    const raw=q.value.trim(),n=ntSemAcento(raw);
    const achadas=todas().filter(p=>!n||ntSemAcento((p.titulo||'Sem título')+' '+p.pastaNome).includes(n));
    it=achadas.map(p=>({tipo:'pg',p}));
    if(raw&&!achadas.some(p=>ntSemAcento(p.titulo||'')===n))it.push({tipo:'cria',titulo:raw});
    sel=Math.min(sel,Math.max(0,it.length-1));
    l.innerHTML=it.length?it.map((x,i)=>{
      if(x.tipo==='cria')return `<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>＋ Criar página "${esc(x.titulo)}"</b><small>Cria subpágina dentro desta página</small></button>`;
      const p=x.p,ehAtlas=p.pastaNome.trim().toLowerCase()==='atlas';
      const ocLbl=p.oculta?(ehAtlas?'Atlas':'↳ '+(pgAcharMeta(p.origem?.mae)?.titulo||'Subpágina')):'';
      const sub=[p.pastaNome?`${NT_SVG.folder} ${esc(p.pastaNome)}`:'',p.fixada?`${NT_SVG.pin} Fixada`:'',ocLbl?esc(ocLbl):''].filter(Boolean).join(' · ');
      return `<button type="button" role="option" class="nt-fr-it${i===sel?' sel':''}" data-i="${i}"><b>${esc(p.titulo||'Sem título')}</b>${sub?`<small>${sub}</small>`:''}</button>`;
    }).join(''):'<p class="mut">Nenhuma página encontrada.</p>';
  };
  const insere=x=>{
    ntModalFecha(ov);
    let pid,titulo;
    if(x.tipo==='cria'){
      pid=ntPaginaCria(ntSubpaginaOpts(c,x.titulo));
      if(!pid)return;
      titulo=x.titulo;
    }else{
      pid=x.p.id;
      titulo=x.p.titulo||'Sem título';
    }
    if(!c.ed)return;
    ntInsereLinkPagina(c,selPos,pid,titulo);
    ntSalvaDoc(c);
  };
  q.addEventListener('input',()=>{sel=0;pinta()});
  q.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(it.length){sel=(sel+(e.key==='ArrowDown'?1:-1)+it.length)%it.length;pinta();l.querySelector('.sel')?.scrollIntoView({block:'nearest'})}}
    else if(e.key==='Enter'&&it[sel]){e.preventDefault();insere(it[sel])}
  });
  l.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b&&it[+b.dataset.i])insere(it[+b.dataset.i])});
  ov.querySelector('.nt-x').onclick=()=>{ntModalFecha(ov);c.ed?.commands.focus(selPos)};
  pinta();q.focus();
}
function ntPaginaFixa(id){
  const p=pgAchar(id);if(!p)return;
  pgMuda(l=>{const x=l.find(y=>y.id===id),fixa=!x.fixada;x.fixada=fixa;x.atualizado=ntAgora();   // vai para o fim da seção de destino
    x.ordem=Math.max(0,...l.filter(y=>y.id!==id&&!!y.fixada===fixa).map(y=>Number(y.ordem)||0))+10});
  ntLateralPinta();
}
function ntPaginaExclui(id){
  if(NP?.pagina===id)ntPeekFecha();
  if(NT.pagina===id){ntAntes();NT.ed?.destroy();NT.ed=null;NT.pagina=null;NT.paginaDados=null}
  pgMuda(l=>{const i=l.findIndex(y=>y.id===id);if(i>=0)l.splice(i,1)});if(!NT.pagina){const p=ntPaginas()[0];if(p)ntPainelAbre(p.id);else render()}toast('Página excluída.');
}
// Reordena dentro da seção (fixadas / páginas): `id` passa para antes (ou depois) de `ref`; só quem mudou de ordem é regravado.
function ntPaginaMove(id,ref,depois,pasta){
  pgMuda(l=>{
    const a=l.find(p=>p.id===id);if(!a)return;
    const alvo=ref&&l.find(p=>p.id===ref);
    if(pasta!==undefined||alvo&&!a.fixada){const dest=pasta??ntPastaDa(alvo);if(a.pasta!==dest){a.pasta=dest;a.atualizado=ntAgora()}}
    const sec=l.filter(p=>!!p.fixada===!!a.fixada&&(a.fixada||ntPastaDa(p)===ntPastaDa(a))&&p.id!==id).sort(ntPgOrdem);
    let i=ref?sec.findIndex(p=>p.id===ref):sec.length;if(i<0)i=sec.length;else if(depois)i++;
    sec.splice(i,0,a);const agora=ntAgora();
    sec.forEach((p,n)=>{const o=(n+1)*10;if(p.ordem!==o){p.ordem=o;p.atualizado=agora}});
  });
}
// 1.50.4: "Preliminares" é uma página ESPECIAL da barra lateral (pasta Laudos, abaixo de Notas USG): só leitura, dados do repo privado
// laudos-tutu-dados em tempo de execução (build/preliminares.js). Não existe em SyncNotas: sem editor, sem menu, sem exclusão, sem sincronização.
const NT_PREL='preliminares';
const NT_LAUDOS='banco-laudos';
const NT_NLAUDOS='notas-laudos';   // 2.5.0: glossário das alterações; na tela é NT.laudos + NT.nl (mesmas travas do Banco de Laudos)
const NT_ATLAS='atlas-vivo';
const NT_ATLAS_AREAS=['Tórax','Neuro e Cabeça & Pescoço','Abdome','Mama','MSK','Geral'];
function ntAtlasOrdemAreas(){
  let ord=SM.d?.notasAtlas?.ordemAreas;
  if(!Array.isArray(ord)||!ord.length){
    try{ord=JSON.parse(localStorage.getItem('bcbr_notas_atlas_v1')||'null')?.ordemAreas}catch(e){ord=null}
  }
  const validas=Array.isArray(ord)?ord.filter(a=>NT_ATLAS_AREAS.includes(a)):[];
  for(const a of NT_ATLAS_AREAS)if(!validas.includes(a))validas.push(a);
  return validas;
}
function ntAtlasNomeArea(ar){
  const n=SM.d?.notasAtlas?.nomesAreas?.[ar];
  return (typeof n==='string'&&n.trim())?n.trim():ar;
}
function ntAtlasEditorDesmonta(key){
  if(!NT._atlasEds)NT._atlasEds=new Map();
  const fechaUm=k=>{
    const c=NT._atlasEds.get(k);if(!c)return;
    NT._atlasEds.delete(k);
    clearTimeout(c.timer);c.timer=0;clearTimeout(c._barraT);clearTimeout(c._tabT);
    if(c.idleId&&typeof cancelIdleCallback==='function')cancelIdleCallback(c.idleId);
    try{if(c.ed&&c.sujo&&c._salvaBloco)c._salvaBloco()}catch(e){}
    try{c.ed?.destroy()}catch(e){}
    if(NT._atlasEdAtivo===c){NT._atlasEdAtivo=null;const sl=document.getElementById('nt_barra');if(sl&&c.barra&&sl.contains(c.barra))sl.replaceChildren()}
    c.ed=null;c.barra?.remove();c.el?.remove();
  };
  if(key){fechaUm(key);return}
  NT._atlasEdGen=(NT._atlasEdGen||0)+1;
  for(const k of [...NT._atlasEds.keys()])fechaUm(k);
  NT._atlasEdAtivo=null;
  const sl=document.getElementById('nt_barra');if(sl&&NT.atlas)sl.replaceChildren();
}
function ntAtlasDesmonta(){
  const tinhaSujo=!!(NT._atlasEds&&[...NT._atlasEds.values()].some(c=>c?.ed&&c.sujo));
  ntAtlasEditorDesmonta();
  if(tinhaSujo)SyncNotas.enviar?.().catch?.(()=>{});
  NT._atlasPgCache?.clear();NT._atlasRaiz=null;try{NT._atlasMod?.desmontarAtlasVivo?.()}catch(e){}
}
async function ntAtlasMonta(){
  const raiz=document.getElementById('nt_raiz');if(!raiz||!NT.atlas||NT._atlasRaiz===raiz)return;
  ntAtlasEditorDesmonta();
  NT._atlasRaiz=raiz;
  if(!NT._atlasEds)NT._atlasEds=new Map();
  if(!NT._atlasPgCache)NT._atlasPgCache=new Map();
  try{
    if(!SyncNotas.estado?.().indiceConhecido||!ntPaginasMeta().length){
      await SyncNotas.listarPaginasCache?.();
      if(!ntPaginasMeta().length)await SyncNotas.listarPaginas();
      if(!NT.atlas||!raiz.isConnected)return;
    }
    const mod=NT._atlasMod||(NT._atlasMod=await import('./atlas/atlas-app.js?v='+encodeURIComponent(window.BCBR_VERSAO||'1')));
    if(!NT.atlas||!raiz.isConnected)return;
    await mod.montarAtlasVivo(raiz,{
      listarPaginas:()=>ntPaginasMeta(),
      listarPastas:()=>ntPastas(),
      abrirPagina:async id=>{let p=null;try{p=await SyncNotas.abrirPagina(id)}catch(e){p=await SyncNotas.abrirPaginaCache?.(id)}if(p)NT._atlasPgCache.set(id,p);return p},
      abrirNoPeek:(id)=>ntPeekAbre(id),
      abrirPaginaInteira:(id)=>ntPainelAbre(id),
      lerConfig:()=>SM.d?.notasAtlas||null,
      salvarConfig:cfg=>{if(SM.d)smMudar(d=>{d.notasAtlas=cfg},'notasAtlas')},
      atualizarLateral:()=>ntLateralPinta(),
      areaFoco:()=>NT.atlasArea||'',
      abrirZoom:(u,lista,idx)=>{if(typeof zoom==='function')zoom(u,lista,idx)},
      toast:t=>{if(typeof toast==='function')toast(t)},
      desmontarEditorBloco:(key)=>ntAtlasEditorDesmonta(key),
      contarBuscaEditor:(key,q)=>{const m=NT._atlasEds?.get(key);if(!m?.ed)return null;return ntAchaTexto(m.ed.state.doc,q).length},
      aplicarBuscaEditor:(key,q,sel,mostrar)=>{const m=NT._atlasEds?.get(key);if(!m?.ed)return false;ntBuscaSet(m,q,sel);if(mostrar&&sel>=0)ntBuscaMostra(m);return true},
      limparBuscaEditores:()=>{if(!NT._atlasEds)return;for(const m of NT._atlasEds.values()){if(!m?.ed)continue;try{ntBuscaLimpaToggles(m);ntBuscaSet(m,'',0)}catch(e){}}},
      salvarTituloBloco:async(aulaId,blocoId,novoTexto)=>{
        const txt=String(novoTexto||'').trim();if(!txt)return false;
        let pg=await SyncNotas.abrirPaginaCache?.(aulaId)||NT._atlasPgCache?.get(aulaId);
        if(!pg){await SyncNotas.listarPaginas();pg=await SyncNotas.abrirPagina(aulaId)}
        if(!pg)return false;
        const idx=(pg.doc?.blocos||[]).findIndex(b=>b.id===blocoId);if(idx<0)return false;
        const agora=ntAgora(),blocos=[...(pg.doc?.blocos||[])],b0=blocos[idx],det=b0.conteudo;
        if(!det||det.type!=='details'||!Array.isArray(det.content))return false;
        const sumOrig=Array.isArray(det.content[0]?.content)?det.content[0].content.filter(n=>n&&n.type==='text'):[];
        const marksOrig=sumOrig.length&&Array.isArray(sumOrig[0].marks)&&sumOrig[0].marks.length&&sumOrig.every(n=>ntIgual(n.marks||[],sumOrig[0].marks))?sumOrig[0].marks:null;
        const noTxt={type:'text',text:txt,...(marksOrig?{marks:marksOrig}:{})};
        blocos[idx]={...b0,atualizado:agora,conteudo:{...det,content:[{type:'detailsSummary',content:[noTxt]},det.content[1]]}};
        const pgAtual={...pg,doc:{v:1,blocos},atualizado:agora};
        NT._atlasPgCache?.set(aulaId,pgAtual);
        SyncNotas.salvarPagina(pgAtual);
        ntMemGuarda(aulaId,pgAtual);
        NT._atlasMod?.sincronizarAulaLocal?.(aulaId,pgAtual);
        return true;
      },
      montarEditorBloco:async(hostEl,aulaId,blocoId)=>{
        if(!hostEl||!hostEl.isConnected)return;
        const key=aulaId+'::'+blocoId;
        if(hostEl.dataset.atlMontado==='1'&&NT._atlasEds?.get(key)?.ed&&hostEl.contains(NT._atlasEds.get(key).el))return;
        ntAtlasEditorDesmonta(key);
        let pg=await SyncNotas.abrirPaginaCache?.(aulaId)||NT._atlasPgCache?.get(aulaId);
        if(!pg){await SyncNotas.listarPaginas();pg=await SyncNotas.abrirPagina(aulaId)}
        if(!NT.atlas||!hostEl.isConnected||hostEl.dataset.atlMontado!=='1')return;
        if(!pg)return;
        NT._atlasPgCache?.set(aulaId,pg);
        const idx=(pg.doc?.blocos||[]).findIndex(b=>b.id===blocoId);
        if(idx<0)return;
        const blk=pg.doc.blocos[idx];
        const corpoOrig=blk?.conteudo?.content?.[1]?.content;
        if(!Array.isArray(corpoOrig))return;
        const mini=Object.assign(ntCtx(),{pagina:aulaId,paginaDados:pg});
        const salvaBloco=()=>{
          if(!mini.ed)return;
          clearTimeout(mini.timer);mini.timer=0;mini.sujo=false;
          const base=NT._atlasPgCache?.get(aulaId)||mini.paginaDados;
          if(!base)return;
          const novoCorpo=ntLazyJson(mini)?.content||[];
          if(!novoCorpo.length)return;
          const agora=ntAgora();
          const blocos=[...(base.doc?.blocos||[])];
          const bIdx=blocos.findIndex(b=>b.id===blocoId);if(bIdx<0)return;
          const b0=blocos[bIdx],det=b0.conteudo;
          blocos[bIdx]={...b0,atualizado:agora,conteudo:{...det,content:[det.content[0],{type:'detailsContent',content:novoCorpo}]}};
          const pgAtual={...base,doc:{v:1,blocos},atualizado:agora};
          mini.paginaDados=pgAtual;
          NT._atlasPgCache?.set(aulaId,pgAtual);
          SyncNotas.salvarPagina(pgAtual);
          ntMemGuarda(aulaId,pgAtual);
          NT._atlasMod?.sincronizarAulaLocal?.(aulaId,pgAtual);
        };
        mini._salvaBloco=salvaBloco;
        NT._atlasEds.set(key,mini);
        ntEditor(mini,corpoOrig.map((n,i)=>({id:blocoId+'_e'+i,atualizado:blk.atualizado,conteudo:n})),salvaBloco);
        if(!hostEl.isConnected||hostEl.dataset.atlMontado!=='1'){ntAtlasEditorDesmonta(key);return}
        ntBarra(mini);ntBarraPinta(mini);
        const ativaBarra=()=>{
          if(!NT.atlas||!mini.barra)return;
          if(NT._atlasEdAtivo&&NT._atlasEdAtivo!==mini){
            const pAnt=NT._atlasEdAtivo.barra?.querySelector('.nt-paleta');if(pAnt)pAnt.hidden=true;
          }
          const sl=document.getElementById('nt_barra');
          if(sl&&sl.firstElementChild!==mini.barra)sl.replaceChildren(mini.barra);
          NT._atlasEdAtivo=mini;
          ntBarraPinta(mini);
        };
        mini.ed.on('focus',ativaBarra);
        mini.ed.on('blur',()=>{if(mini.sujo)salvaBloco()});
        mini.el.addEventListener('pointerdown',ativaBarra);
        hostEl.replaceChildren(mini.el);
        const sl=document.getElementById('nt_barra');
        if(sl&&!sl.firstElementChild)ativaBarra();
      },
    });
    (async()=>{try{await SyncNotas.listarPaginas();if(NT.atlas&&NT._atlasMod?.atualizarAtlasVivo)NT._atlasMod.atualizarAtlasVivo()}catch(e){}})();
  }catch(e){
    if(raiz.isConnected)raiz.innerHTML=`<div class="card"><p class="mut">Erro ao carregar Atlas: ${esc(e.message)}</p></div>`;
  }
}
function ntEmpilhaAntesEspecial(urlId){
  const sai=NT.pagina&&NT.ed&&!NT.prel&&!NT.laudos&&!NT.atlas?ntNavSnap():null;
  if(NT.pagina&&NT.paginaDados&&NT.ed)ntMemGuarda(NT.pagina,NT.paginaDados);
  if(sai){
    NTN.pilha.push(sai);NTN.fut.length=0;NTN.seq++;
    if(typeof history!=='undefined')try{if(history.state?.ntPeek||history.state?.ntLat){NT.latHist=false;history.replaceState({ntSeq:NTN.seq},'',ntAbaUrl(urlId))}else history.pushState({ntSeq:NTN.seq},'',ntAbaUrl(urlId))}catch(e){}
    return true;
  }
  if(typeof history!=='undefined')try{if(history.state?.ntLat)NT.latHist=false;history.replaceState({ntSeq:NTN.seq},'',ntAbaUrl(urlId))}catch(e){}
  return false;
}
function ntAtlasAbre(area=''){
  if(!SM.d)return;
  const alvoArea=String(area||'');
  if(NT.atlas&&NT._atlasMod?.definirAreaFoco&&document.getElementById('nt_raiz')?.isConnected){
    NT.atlasArea=alvoArea;
    document.title=NT.atlasArea?`${NT.atlasArea} — Atlas`:'Atlas';
    NT._atlasMod.definirAreaFoco(NT.atlasArea);
    document.querySelectorAll('#nt_lat .nt-pg-it[data-pg^="atlas-vivo"]').forEach(el=>{
      const ar=el.dataset.atlasArea||'';
      el.classList.toggle('on',NT.atlas&&ar===NT.atlasArea);
    });
    return;
  }
  ntAntes();ntEmpilhaAntesEspecial(NT_ATLAS);ntLaudosDesmonta();NT.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();NT.visita=(NT.visita||0)+1;
  NT._progId=(NT._progId||0)+1;NT._progResto=null;NT._progFlush=null;
  NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;NT.pagina=null;NT.paginaDados=null;NT.erro='';NT.carregando=false;NT.sujo=false;NT.latMov=false;NT.prel=false;NT.laudos=false;NT.atlas=true;NT.atlasArea=alvoArea;
  document.title=NT.atlasArea?`${NT.atlasArea} — Atlas`:'Atlas';
  try{localStorage.setItem('bcbr_ultima_pagina',NT_ATLAS)}catch(e){}
  if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render();
}
function ntAtlasClique(e,area=''){if(e.ctrlKey||e.metaKey||e.shiftKey||e.button){ntAntes();return true}ntLateralFechaMovel();ntLateralFechaHover();ntAtlasAbre(area);return false}
function ntLaudosDesmonta(){NT._laudosRaiz=null;try{NT._laudosMod?.desmontarBancoLaudos?.()}catch(e){}try{NT._nlMod?.desmontarNotasLaudos?.()}catch(e){}}
async function ntLaudosMonta(){
  const raiz=document.getElementById('nt_raiz');if(!raiz||!NT.laudos||NT._laudosRaiz===raiz)return;
  NT._laudosRaiz=raiz;
  try{
    if(NT.nl){
      const m=NT._nlMod||(NT._nlMod=await import('./laudos/notas-laudos.js?v='+encodeURIComponent(window.BCBR_VERSAO||'1')));
      if(NT.laudos&&NT.nl&&raiz.isConnected)await m.montarNotasLaudos(raiz,{abrirBanco:()=>ntLaudosAbre()});
      return;
    }
    const mod=NT._laudosMod||(NT._laudosMod=await import('./laudos/laudos-app.js?v='+encodeURIComponent(window.BCBR_VERSAO||'1')));
    if(!NT.laudos||NT.nl||!raiz.isConnected)return;
    await mod.montarBancoLaudos(raiz,{
      listarPaginasNotas:()=>ntPaginasMeta().map(p=>({id:p.id,titulo:p.titulo||'Sem título'})),
      criarFlashcard:({f,v,tg})=>{
        const c={id:'c'+Date.now().toString(36),f,v,tg:tg||'Banco de Laudos',u:Date.now()};
        cards.push(c);persist('c:'+hk(c.id,32));
        if(typeof toast==='function')toast('Flashcard criado!');
      },
      enviarParaNota:async(paginaId,{tituloToggle,linhas})=>{
        const p=await SyncNotas.abrirPagina(paginaId);
        if(!p)throw new Error('Página não encontrada');
        const agora=ntAgora(),id=ntNovoId();
        const cont=ntParse(Array.isArray(linhas)?linhas:String(linhas||'').split(/\r?\n/));
        const bloco={id,atualizado:agora,conteudo:{type:'details',attrs:{id},content:[
          {type:'detailsSummary',...(String(tituloToggle||'').trim()?{content:ntTxt(String(tituloToggle).trim())}:{})},
          {type:'detailsContent',content:cont.length?cont:[ntPar('')]}]}};
        const blocos=[...(p.doc?.blocos||[]),bloco];
        await SyncNotas.salvarPagina({...p,doc:{v:1,blocos},atualizado:agora});
        if(typeof toast==='function')toast('Laudo enviado para a nota!');
      },
      toast:t=>{if(typeof toast==='function')toast(t)},
    });
  }catch(e){
    if(raiz.isConnected)raiz.innerHTML=`<div class="card"><p class="mut">Erro ao carregar ${NT.nl?'Notas Laudos':'Banco de Laudos'}: ${esc(e.message)}</p></div>`;
  }
}
function ntLaudosAbre(nl=false){
  if(!SM.d)return;ntAntes();ntEmpilhaAntesEspecial(nl?NT_NLAUDOS:NT_LAUDOS);ntLaudosDesmonta();ntAtlasDesmonta();NT.visita=(NT.visita||0)+1;
  NT._progId=(NT._progId||0)+1;NT._progResto=null;NT._progFlush=null;
  NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;NT.pagina=null;NT.paginaDados=null;NT.erro='';NT.carregando=false;NT.sujo=false;NT.latMov=false;NT.prel=false;NT.atlas=false;NT.laudos=true;NT.nl=nl===true;NT.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();
  document.title=NT.nl?'Notas Laudos':'Banco de Laudos';
  try{localStorage.setItem('bcbr_ultima_pagina',NT.nl?NT_NLAUDOS:NT_LAUDOS)}catch(e){}
  if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render();
}
function ntLaudosClique(e,nl=false){if(e.ctrlKey||e.metaKey||e.shiftKey||e.button){ntAntes();return true}ntLateralFechaMovel();ntLateralFechaHover();ntLaudosAbre(nl);return false}
function ntPrelAbre(){
  if(!SM.d)return;ntAntes();ntEmpilhaAntesEspecial(NT_PREL);ntLaudosDesmonta();ntAtlasDesmonta();NT.visita=(NT.visita||0)+1;
  NT._progId=(NT._progId||0)+1;NT._progResto=null;NT._progFlush=null;
  NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;NT.pagina=null;NT.paginaDados=null;NT.erro='';NT.carregando=false;NT.sujo=false;NT.latMov=false;NT.laudos=false;NT.atlas=false;NT.prel=true;NT.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();
  document.title='Preliminares';
  try{localStorage.setItem('bcbr_ultima_pagina',NT_PREL)}catch(e){}
  if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render();
}
function ntPrelClique(e){if(e.ctrlKey||e.metaKey||e.shiftKey||e.button){ntAntes();return true}ntLateralFechaMovel();ntLateralFechaHover();ntPrelAbre();return false}
// ===== 1.77: painel flutuante (peek) — a página do link abre sobre a atual, que não é tocada (rolagem, toggles, editor) =====
let ntPeekVoltou=false;
function ntPeekMsg(c,t){if(c.msgEl)c.msgEl.textContent=t}
async function ntPeekAbre(id,pilha=[]){
  if(!SM.d||!id)return;
  if(id===NT_PREL||id===NT_LAUDOS||id===NT_NLAUDOS||id===NT_ATLAS){ntPeekFecha();ntPainelAbre(id);return}
  if(id===NT.pagina){toast('Esta página já está aberta atrás do painel.');return}
  if(!window.TT)return;
  const tinha=!!NP,hist=tinha?NP.hist:false;ntPeekDesmonta(true);
  const c=Object.assign(ntCtx(),{pagina:id,paginaDados:null,pilha,carregando:true,erro:'',hist});NP=c;
  if(!tinha&&typeof history!=='undefined'){try{history.pushState({ntPeek:true},'',location.href);c.hist=true}catch(e){}}
  const ov=document.createElement('div');ov.className='nt-pan';ov.id='nt_pan';ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-label','Página');
  ov.innerHTML=`<div class="nt-pan-c"><div class="nt-pan-topo"><button type="button" class="nt-pan-b" data-a="volta" title="Voltar à página anterior do painel" aria-label="Voltar"${pilha.length?'':' hidden'}>←</button><div class="nt-pan-barra"></div><button type="button" class="nt-pan-b" data-a="aba" title="Abrir em página inteira" aria-label="Abrir em página inteira">${NT_SVG.ext}</button><button type="button" class="nt-pan-b" data-a="x" title="Fechar (Esc)" aria-label="Fechar">${NT_SVG.x}</button></div><div class="nt-pan-corpo"><input class="nt-pan-titulo" aria-label="Título da página" placeholder="Sem título" maxlength="200"><p class="mut nt-pan-msg"></p><div class="nt-pan-ed"></div></div></div>`;
  c.ov=ov;c.corpo=ov.querySelector('.nt-pan-corpo');c.tituloEl=ov.querySelector('.nt-pan-titulo');c.edEl=ov.querySelector('.nt-pan-ed');c.msgEl=ov.querySelector('.nt-pan-msg');c.slot=ov.querySelector('.nt-pan-barra');
  c.tituloEl.addEventListener('input',()=>{clearTimeout(c.tTimer);c.tTimer=setTimeout(()=>ntPeekTitulo(c),600)});
  c.tituloEl.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();c.ed?.commands.focus()}});
  ov.addEventListener('pointerdown',e=>{c.fora=e.target===ov});
  ov.addEventListener('click',e=>{const b=e.target.closest('[data-a]');
    if(b){const a=b.dataset.a;if(a==='x')ntPeekFecha();else if(a==='aba'){const pid=c.pagina;NT.atlas=false;ntAtlasDesmonta();ntPeekDesmonta(true);ntPainelAbre(pid)}else if(a==='volta'){const ant=c.pilha.at(-1);if(ant)ntPeekAbre(ant,c.pilha.slice(0,-1))}return}
    if(e.target===ov&&c.fora)ntPeekFecha()});
  document.body.appendChild(ov);
  ntPeekMsg(c,'Carregando página…');
  try{
    let p=await SyncNotas.abrirPaginaCache?.(id);
    if(!p){await smCarga;await SyncNotas.listarPaginas();p=await SyncNotas.abrirPagina(id)}
    if(NP!==c)return;
    c.paginaDados=p;c.carregando=false;ntPeekPinta(c);
    (async()=>{try{await SyncNotas.listarPaginas();await ntPeekSincroniza()}catch(e){}})();
  }catch(e){if(NP!==c)return;c.carregando=false;c.erro=e.message;ntPeekPinta(c)}
}
function ntPeekPinta(c){
  if(NP!==c)return;
  if(c.erro){ntPeekMsg(c,c.erro);return}
  const v=ntValidos(c.paginaDados?.doc?.blocos);
  if(v.corrompido||v.ruins.length){ntPeekMsg(c,'Não foi possível abrir este documento. A versão salva foi preservada.');return}
  c.tituloEl.value=c.paginaDados.titulo||'';ntPeekMsg(c,'');
  const prog=v.bons.length>NT_PROG_LIM,ini=prog?v.bons.slice(0,NT_PROG_LOTE):v.bons;
  ntLazyDecide(c,v.bons);c.shown=ini.slice();ntEditor(c,ini,()=>ntSalvaDoc(c));ntBarra(c);ntBarraPinta(c);
  if(prog)ntProgramaResto(c,v.bons.slice(NT_PROG_LOTE),ini.at(-1)?.id);
  c.edEl.replaceChildren(c.el);c.slot.replaceChildren(c.barra);ntPaginaLinks();ntPreCarrega(c);
}
function ntPeekTitulo(c){
  clearTimeout(c.tTimer);const el=c.tituloEl,p=c.paginaDados;if(!el||!p||p.titulo===el.value)return;
  p.titulo=el.value;p.atualizado=ntAgora();SyncNotas.salvarPagina(p);ntLateralPinta();
}
function ntPeekAntes(c){if(c.ed&&c.sujo)ntSalvaDoc(c);ntPeekTitulo(c)}
async function ntPeekSincroniza(){   // sync remoto com o painel aberto (mesma regra do ntSincroniza: nunca sobrepõe edição em curso)
  const c=NP;if(!c||c.carregando||!c.paginaDados)return;const id=c.pagina;
  try{
    const est=SyncNotas.estado();if(est.indiceConhecido&&!est.paginas.some(x=>x.id===id)){ntPeekFecha();toast('Página excluída.');return}
    const p=await SyncNotas.abrirPagina(id);if(NP!==c||c.sujo)return;
    c.paginaDados=p;if(c._progFlush)c._progFlush();
    if(c.ed&&!ntIgual(p.doc.blocos,c.shown)){const v=ntValidos(p.doc.blocos);if(v.ruins.length||v.corrompido)return;ntAplicaNoEditor(c,p.doc.blocos);c.shown=p.doc.blocos}
    if(c.tituloEl&&document.activeElement!==c.tituloEl)c.tituloEl.value=p.titulo||'';
  }catch(e){}
}
function ntPeekDesmonta(semHist){
  const c=NP;if(!c)return;
  ntPeekAntes(c);clearTimeout(c._barraT);clearTimeout(c.tTimer);c._progId=(c._progId||0)+1;
  if(c.buscaEl)try{ntBuscaFecha(c)}catch(e){}
  try{c.ed?.destroy()}catch(e){}
  c.ed=null;c.barra?.remove();c.ov?.remove();c.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();NP=null;
  if(NT.atlas&&NT._atlasMod?.atualizarAtlasVivo)NT._atlasMod.atualizarAtlasVivo();
  if(!semHist&&c.hist&&typeof history!=='undefined'&&history.state?.ntPeek){ntPeekVoltou=true;history.back()}
}
function ntPeekFecha(){ntPeekDesmonta(false)}
window.addEventListener('popstate',()=>{if(ntPeekVoltou){ntPeekVoltou=false;return}if(NP&&NP.hist&&!history.state?.ntPeek)ntPeekDesmonta(true)});   // Voltar do celular fecha o painel
// Toda página usa o mesmo editor e a área principal.
function ntNavSnap(){
  let foco=null;try{const b=ntBlocoEm(NT.ed.state.doc,NT.ed.state.selection.from);foco=b?.node?.attrs?.id||null}catch(e){}
  return {pagina:NT.pagina,scroll:window.scrollY,foco};
}
const ntNavHist=(id,op)=>{if(op?.restaura||op?.semPilha)return;   // (voltar/avançar: a entrada do history já está certa)
  try{history.replaceState({ntSeq:NTN.seq},'',ntAbaUrl(id))}catch(e){}};
// após montar: restaura o lugar exato (rolagem + bloco em foco) ou vai ao bloco do link
function ntPosMonta(op,bloco){
  const r=op?.restaura;
  if(r){
    window.scrollTo(0,r.scroll||0);
    if(r.scroll){const p=NT.pagina;requestAnimationFrame(()=>{if(NT.pagina===p)window.scrollTo(0,r.scroll)})}
    if(r.foco&&NT.ed)try{const st=NT.ed.state;let pos=null;st.doc.forEach((n,o)=>{if(pos==null&&n.attrs?.id===r.foco)pos=o});if(pos!=null)NT.ed.view.dispatch(st.tr.setSelection(TT.pm.state.Selection.near(st.doc.resolve(pos+1))).setMeta('addToHistory',false))}catch(e){}
    return;
  }
  if(bloco)ntVaiBloco(NT,bloco);
}
async function ntNavPop(s){   // popstate do navegador (Voltar/Avançar, Alt+←/→, botão de voltar do celular)
  if(s===NTN.seq)return;
  const atual=NT.pagina&&NT.ed&&!NT.prel&&!NT.laudos&&!NT.atlas?ntNavSnap():null;let alvo=null;
  if(s<NTN.seq){if(atual)NTN.fut.push(atual);while(NTN.seq>s&&NTN.pilha.length){alvo=NTN.pilha.pop();NTN.seq--;if(NTN.seq>s&&NTN.pilha.length)NTN.fut.push(alvo)}}
  else{if(atual)NTN.pilha.push(atual);while(NTN.seq<s&&NTN.fut.length){alvo=NTN.fut.pop();NTN.seq++;if(NTN.seq<s&&NTN.fut.length)NTN.pilha.push(alvo)}}
  NTN.seq=s;
  if(alvo){if(NP)ntPeekDesmonta(true);await ntPainelAbre(alvo.pagina,'',{restaura:alvo})}
  else{const p=new URLSearchParams(location.search).get('pagina');if(p&&p!==NT.pagina){if(NP)ntPeekDesmonta(true);await ntPainelAbre(p,'',{semPilha:true})}}   // entrada de antes de recarregar: abre pela URL
}
function ntNavVai(d){const alvo=NTN.seq+d;ntNavPop(alvo);try{NTN.ign.push({s:alvo,t:Date.now()});history.go(d)}catch(e){NTN.ign.pop()}}
function ntVoltarClique(){if(NTN.pilha.length)ntNavVai(-1)}
function ntAvancarClique(){if(NTN.fut.length)ntNavVai(1)}
function ntVoltarPara(idx){const d=idx-NTN.pilha.length;if(d<0)ntNavVai(d)}
window.addEventListener('popstate',()=>{
  const s=history.state?.ntSeq;if(typeof s!=='number')return;
  NTN.ign=NTN.ign.filter(x=>Date.now()-x.t<3000);const i=NTN.ign.findIndex(x=>x.s===s);if(i>=0){NTN.ign.splice(i,1);return}
  ntNavPop(s);
});
document.addEventListener('keydown',e=>{
  if(!e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')||typeof tela==='undefined'||tela!=='notas'||document.getElementById('nt_pan'))return;
  const volta=e.key==='ArrowLeft';if(volta?!NTN.pilha.length:!NTN.fut.length)return;
  e.preventDefault();e.stopPropagation();volta?ntVoltarClique():ntAvancarClique();
},true);
async function ntPainelAbre(id,bloco,op={}){
  if(id===NT_PREL){ntPrelAbre();return}
  if(id===NT_LAUDOS){ntLaudosAbre();return}
  if(id===NT_NLAUDOS){ntLaudosAbre(true);return}
  if(id===NT_ATLAS){ntAtlasAbre();return}
  if(!SM.d)return;ntLaudosDesmonta();ntAtlasDesmonta();NT.laudos=false;NT.prel=false;NT.atlas=false;NT.selMultiMode=false;document.getElementById('nt_bsel_bar')?.remove();ntAntes();const visita=(NT.visita||0)+1;NT.visita=visita;
  // 1.79: guarda o lugar da página que está saindo (pilha de Voltar) e o doc dela em memória
  const sai=NT.pagina&&NT.ed&&NT.pagina!==id?ntNavSnap():null;
  if(NT.pagina&&NT.paginaDados&&NT.ed)ntMemGuarda(NT.pagina,NT.paginaDados);
  if(sai&&!op.restaura&&!op.semPilha){
    NTN.pilha.push(sai);NTN.fut.length=0;NTN.seq++;
    try{if(history.state?.ntPeek||history.state?.ntLat){NT.latHist=false;history.replaceState({ntSeq:NTN.seq},'',ntAbaUrl(id))}else history.pushState({ntSeq:NTN.seq},'',ntAbaUrl(id))}catch(e){}
  }else if(history.state?.ntLat){try{NT.latHist=false;history.replaceState({ntSeq:NTN.seq},'',location.href)}catch(e){}}
  NT._progId=(NT._progId||0)+1;NT._progResto=null;NT._progFlush=null;
  const jaNotas=typeof tela!=='undefined'&&tela==='notas'&&!NT.prel&&!NT.laudos&&!NT.atlas&&!!document.querySelector('.nt-conteudo #nt_titulo');
  try{
    let doCache=ntMemPega(id);
    if(!doCache){await SyncNotas.listarPaginasCache?.();doCache=await SyncNotas.abrirPaginaCache?.(id)}
    if(NT.visita!==visita)return;
    if(doCache){
      NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;
      NT.pagina=id;NT.paginaDados=doCache;NT.erro='';NT.carregando=false;NT.sujo=false;NT.latMov=false;ntAbertosCache=null;
      document.title=doCache.titulo||'Sem título';
      ntUltSalva(id);
      if(typeof history!=='undefined')ntNavHist(id,op);
      if(!(jaNotas&&ntAtualizaCabecalho())){if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render()}
      await ntMonta();ntPosMonta(op,bloco);if(!op.restaura&&!bloco)window.scrollTo(0,0);ntPreCarrega(NT);
      (async()=>{try{await smCarga;await SyncNotas.listarPaginas();if(NT.visita!==visita||NT.pagina!==id)return;await ntSincroniza()}catch(e){}})();
      return;
    }
    NT.ed?.destroy();NT.ed=null;NT.el=null;NT.barra=null;NT.shown=null;
    NT.pagina=id;NT.paginaDados=null;NT.erro='';NT.carregando=true;NT.sujo=false;NT.latMov=false;ntAbertosCache=null;
    const conhecido=pgAcharMeta(id);if(conhecido)document.title=conhecido.titulo||'Sem título';
    ntUltSalva(id);
    if(typeof history!=='undefined')ntNavHist(id,op);
    if(typeof go==='function'&&tela!=='notas')go('notas');else if(typeof render==='function')render();
    await smCarga;
    await SyncNotas.listarPaginas();
    let p;
    try{p=await SyncNotas.abrirPagina(id)}catch(e){
      const est=SyncNotas.estado(),semNotas=est.indiceConhecido&&!est.paginas.some(x=>x.id==='notas');
      if(id!=='notas'||(!semNotas&&(e.status!==404||est.erro||SM.erro)))throw e;
      // 1.49.1: com notasDoc antigo ainda no plano, a página nasce dele (nunca vazia por cima do legado).
      const leg=SM.d?.notasDoc?.blocos?.length?JSON.parse(JSON.stringify(SM.d.notasDoc)):null;
      const doc=leg||{v:1,blocos:ntBlocos({content:[ntPar('')]},[])};
      SyncNotas.salvarPagina({id,titulo:'Notas',pasta:'',ordem:0,doc,atualizado:leg?(leg.atualizado||leg.blocos.reduce((a,b)=>String(b.atualizado||'')>a?String(b.atualizado):a,'')||ntAgora()):ntAgora()});
      p=await SyncNotas.abrirPagina(id);
    }
    if(NT.visita!==visita)return;
    NT.paginaDados=p;ntAplicaLargura();document.title=p.titulo||'Sem título';
    ntUltSalva(id);
    if(typeof history!=='undefined')ntNavHist(id,op);
  }catch(e){if(NT.visita===visita)NT.erro=e.message}
  finally{if(NT.visita===visita&&NT.carregando){NT.carregando=false;render();await ntMonta();ntPosMonta(op,bloco);ntPreCarrega(NT)}}
}
const NTA=(()=>{try{const q=new URLSearchParams(location.search);return q.get('pagina')||(q.get('aba')==='notas'?'notas':'')}catch(e){return ''}})();
const NTB=(()=>{try{return new URLSearchParams(location.search).get('bloco')||''}catch(e){return ''}})();
const ntAbaUrl=id=>new URL('./?pagina='+encodeURIComponent(id),location.href).href;
// 1.78: link interno de texto: ?pagina=<id> abre no painel flutuante; com &bloco=<id do bloco>: ?pagina=<id>&bloco=<id do bloco>. Abre a página (se preciso), abre os toggles ancestrais, rola e destaca ~1,5 s.
function ntBlocoHref(h){try{const u=new URL(h,location.href);if(u.origin!==location.origin||u.pathname!==location.pathname)return null;const p=u.searchParams.get('pagina'),b=u.searchParams.get('bloco');return p?{p,b:b||''}:null}catch(e){return null}}
function ntVaiBloco(c,bloco){
  if(!c?.el||!bloco)return false;
  c._progFlush?.();
  const acha=()=>[...c.el.querySelectorAll('[data-id]')].find(e=>e.dataset.id===bloco);
  let el=acha();
  for(let i=0;!el&&c.lazy?.size&&i<30;i++){const pai=ntLazyPaiDe(c,bloco);if(!pai)break;ntLazyExp(c,{id:pai,raso:true});el=acha()}   // 1.79: ancestrais fechados guardados
  if(!el)return false;
  for(let d=el.closest('[data-type="details"]');d;d=d.parentElement?.closest('[data-type="details"]')){ntPoeAberto(d,true);if(d.dataset.id)ntAbertoSalva(d.dataset.id,true)}
  el.scrollIntoView({block:'center'});
  c.alvoId=bloco;const marca=()=>{try{c.ed?.view.dispatch(c.ed.state.tr.setMeta('ntAlvo',1))}catch(e){}};marca();   // (destaque por decoração: o ProseMirror apaga classe posta à mão)
  clearTimeout(c._alvoT);c._alvoT=setTimeout(()=>{c.alvoId=null;marca()},1500);return true;
}
function ntAlvoExt(c){
  const {Plugin,PluginKey}=TT.pm.state,{Decoration,DecorationSet}=TT.pm.view,K=new PluginKey('alvoBloco');
  const calc=(doc,alvoId)=>{
    const ds=[];doc.forEach((n,pos)=>{
      if(n.type.name==='details'&&n.firstChild?.textContent?.trim().toLowerCase()==='aparece em')ds.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-aparece-oculto'}));
    });
    if(alvoId)doc.descendants((n,pos)=>{if(n.attrs?.id===alvoId){ds.push(Decoration.node(pos,pos+n.nodeSize,{class:'nt-alvo'}));return false}});
    return ds.length?DecorationSet.create(doc,ds):DecorationSet.empty;
  };
  return TT.Extension.create({name:'alvoBloco',addProseMirrorPlugins(){return [new Plugin({key:K,
    state:{init:(_,st)=>({alvoId:c.alvoId||null,deco:calc(st.doc,c.alvoId||null)}),apply(tr,v){
      if(!tr.docChanged&&!tr.getMeta('ntAlvo'))return v;
      const alvoId=c.alvoId||null;
      return {alvoId,deco:calc(tr.doc,alvoId)};
    }},
    props:{decorations:st=>K.getState(st).deco}})]}});
}
async function ntIrBloco(p,b){
  if(NT.pagina===p&&!NT.carregando&&NT.ed&&!NT.prel&&!NT.laudos&&!NT.atlas){if(NP)ntPeekFecha();if(!ntVaiBloco(NT,b))toast('Bloco não encontrado.');return}
  if(NP)ntPeekDesmonta(true);
  await ntPainelAbre(p,b);
}
// 1.78: em ociosidade, traz para a memória as páginas linkadas da página aberta (o clique no link monta o painel sem ler o disco).
function ntPreCarrega(c){
  if(!c?.el||!SyncNotas.abrirPaginaCache)return;
  const roda=()=>{if(!c.el)return;const ids=new Set();c.el.querySelectorAll('.nt-plink[data-pagina]').forEach(e=>ids.add(e.dataset.pagina));
    c.el.querySelectorAll('a[href]').forEach(a=>{const b=ntBlocoHref(a.getAttribute('href'));if(b)ids.add(b.p)});
    ids.forEach(id=>{if(id&&id!==c.pagina)SyncNotas.abrirPaginaCache(id).catch(()=>{})})};
  if(typeof requestIdleCallback==='function')requestIdleCallback(roda,{timeout:2000});else setTimeout(roda,300);
}
// 1.84.0: guarda também a página aberta antes desta ("Continuar estudando" no celular); a última continua em bcbr_ultima_pagina.
function ntUltSalva(id){try{const u=localStorage.getItem('bcbr_ultima_pagina');if(u&&u!==id)localStorage.setItem('bcbr_pagina_anterior',u);localStorage.setItem('bcbr_ultima_pagina',id)}catch(e){}}
function ntAbaAbre(id){ntAntes();window.open(ntAbaUrl(id),'_blank','noopener')}
function ntPgClique(e,id){if(e.ctrlKey||e.metaKey||e.shiftKey||e.button){ntAntes();return true}ntLateralFechaMovel();ntLateralFechaHover();ntPainelAbre(id);return false}
// 1.85.0: no celular, abrir uma pagina pelo painel de paginas fecha o painel (a pagina aparece por cima, sem o painel parado atras).
// 1.88.0: fecha SEM history.back(): o back assíncrono desfazia a navegação para a página tocada (popstate voltava à página anterior); a entrada ntLat é trocada por replaceState em ntPainelAbre.
function ntLateralFechaMovel(){if(typeof ntMovel==='function'&&ntMovel()&&NT.latMov){NT.latMov=false;NT.latHist=false;ntLatEntrou=false;const c=document.querySelector('.nt-corpo');c?.classList.remove('lat-hover');c?.classList.add('lat-off');document.getElementById('nt_lat_bt')?.setAttribute('aria-expanded','false')}}
function ntLateralFechaHover(){clearTimeout(ntLatT);ntLatEntrou=false;document.querySelector('.nt-corpo.lat-hover')?.classList.remove('lat-hover')}
function ntAbaIni(){if(NTA)go('notas')}
setTimeout(ntAbaIni,0);

// ===== Barra lateral retrátil: Fixadas / Páginas, arrastar para ordenar =====
const ntMovel=()=>matchMedia('(max-width:700px)').matches;
function ntLateralAberta(){if(ntMovel())return !!NT.latMov;try{return localStorage.getItem(NT_LAT)!=='0'}catch(e){return true}}   // celular: sempre começa recolhida
// Largura (por aparelho, 180 a 480 px; duplo clique na margem volta a 230) e abertura temporária ao passar o mouse sobre o ☰ (só mouse, só no PC).
const ntLatClamp=w=>Math.max(180,Math.min(480,Math.round(w)||230));
const ntLatW=()=>{try{return ntLatClamp(+localStorage.getItem(NT_LATW)||230)}catch(e){return 230}};
function ntFmtAlterna(){NT.fmt=!NT.fmt;document.querySelector('.nt')?.classList.toggle('nt-fmt-on',NT.fmt);document.getElementById('nt_aa_bt')?.setAttribute('aria-pressed',String(!!NT.fmt))}   // 1.86.0: celular — "Aa" mostra/esconde a fileira de formatação (no lugar da barra acima do teclado)
function ntLateralAlterna(){
  const corpo=document.querySelector('.nt-corpo');if(!corpo)return;
  corpo.classList.remove('lat-hover');ntLatEntrou=false;   // clicar no botão fixa (ou solta) a barra
  const off=corpo.classList.toggle('lat-off');
  if(ntMovel())NT.latMov=!off;else try{localStorage.setItem(NT_LAT,off?'0':'1')}catch(e){}
  document.getElementById('nt_lat_bt')?.setAttribute('aria-expanded',String(!off));
  // 1.86.0: celular — o painel de paginas ganha uma entrada no history: o Voltar/gesto do sistema fecha o painel (sem sair das Notas)
  if(ntMovel()&&typeof history!=='undefined'){
    if(!off&&!NT.latHist){try{history.pushState({ntLat:true,ntSeq:NTN.seq},'',location.href);NT.latHist=true}catch(e){}}
    else if(off&&NT.latHist){NT.latHist=false;if(history.state?.ntLat){NT.latVoltou=true;try{history.back()}catch(e){NT.latVoltou=false}}}
  }
}
window.addEventListener('popstate',()=>{
  if(NT.latVoltou){NT.latVoltou=false;NT.latHist=false;return}
  if(NT.latHist&&!history.state?.ntLat){
    NT.latHist=false;NT.latMov=false;
    const corpo=document.querySelector('.nt-corpo');corpo?.classList.add('lat-off');document.getElementById('nt_lat_bt')?.setAttribute('aria-expanded','false');
  }
});
// Ao cruzar o breakpoint, aplique a preferência do modo de destino. Uma
// lateral de desktop aberta não pode cobrir o botão de abertura no celular.
if(typeof matchMedia==='function')matchMedia('(max-width:700px)').addEventListener?.('change',()=>{
  const corpo=document.querySelector('.nt-corpo');if(!corpo)return;
  const aberta=ntLateralAberta();corpo.classList.toggle('lat-off',!aberta);corpo.classList.remove('lat-hover');ntLatEntrou=false;
  document.getElementById('nt_lat_bt')?.setAttribute('aria-expanded',String(aberta));
});
let ntLatT=0,ntLatEntrou=false;const NT_LAT_ATRASO=150,NT_LAT_ATRASO_SAIR=20;   // 1.49/1.92.4: tolerância ao ir do botão à barra; ao sair da barra aberta fecha quase instantâneo
document.addEventListener('pointerover',e=>{
  if(e.pointerType!=='mouse')return;
  const corpo=document.querySelector('.nt-corpo');if(!corpo)return;
  const em=e.target.closest?.('#nt_lat_bt,#nt_lat,#nt_lat_rz');
  if(em){
    clearTimeout(ntLatT);
    if(em.id==='nt_lat_bt'&&corpo.classList.contains('lat-off')&&!corpo.classList.contains('lat-hover')&&!ntMovel()){
      ntLatEntrou=false;
      corpo.style.setProperty('--nt-lat-x',corpo.getBoundingClientRect().left+'px');corpo.classList.add('lat-hover');
    }else if(em.id!=='nt_lat_bt'&&corpo.classList.contains('lat-hover')){
      ntLatEntrou=true;
    }
    return;
  }
  if(corpo.classList.contains('lat-hover')){clearTimeout(ntLatT);ntLatT=setTimeout(()=>{corpo.classList.remove('lat-hover');ntLatEntrou=false},ntLatEntrou?NT_LAT_ATRASO_SAIR:NT_LAT_ATRASO)}   // tolerância no caminho do botão até a barra; quase instantâneo ao sair da barra
});
document.documentElement?.addEventListener('mouseleave',()=>{const c=document.querySelector('.nt-corpo.lat-hover');if(c){clearTimeout(ntLatT);ntLatT=setTimeout(()=>{c.classList.remove('lat-hover');ntLatEntrou=false},ntLatEntrou?NT_LAT_ATRASO_SAIR:NT_LAT_ATRASO)}});
document.addEventListener('pointerdown',e=>{   // arrastar a margem direita da barra muda a largura
  const rz=e.target.closest?.('#nt_lat_rz');if(!rz||e.button!==0)return;
  const corpo=rz.closest('.nt-corpo'),x0=e.clientX,w0=document.getElementById('nt_lat').offsetWidth;let w=w0;e.preventDefault();
  try{rz.setPointerCapture(e.pointerId)}catch(x){}rz.classList.add('arrasta');
  const mv=ev=>{w=ntLatClamp(w0+ev.clientX-x0);corpo.style.setProperty('--nt-lat-w',w+'px')},
    fim=()=>{rz.removeEventListener('pointermove',mv);rz.removeEventListener('pointerup',fim);rz.removeEventListener('pointercancel',fim);rz.classList.remove('arrasta');try{localStorage.setItem(NT_LATW,String(w))}catch(x){}};
  rz.addEventListener('pointermove',mv);rz.addEventListener('pointerup',fim);rz.addEventListener('pointercancel',fim);
});
document.addEventListener('dblclick',e=>{if(!e.target.closest?.('#nt_lat_rz'))return;try{localStorage.removeItem(NT_LATW)}catch(x){}document.querySelector('.nt-corpo')?.style.setProperty('--nt-lat-w','230px')});
function ntLateralBotao(){return `<button type="button" class="nt-pan-b nt-lat-bt" id="nt_lat_bt" onclick="ntLateralAlterna()" title="Passe o mouse para ver a lista de páginas; clique para fixar ou soltar" aria-label="Páginas" aria-expanded="${ntLateralAberta()}">☰</button>`}
function ntLateralEstrutura(conteudo){return `<div class="nt-corpo${ntLateralAberta()?'':' lat-off'}" style="--nt-lat-w:${ntLatW()}px"><aside class="nt-lat" id="nt_lat" aria-label="Páginas">${ntLateralHtml()}</aside><div class="nt-lat-rz" id="nt_lat_rz" role="separator" aria-orientation="vertical" aria-label="Largura da barra de páginas" title="Arraste para mudar a largura (duplo clique volta ao padrão)"></div><div class="nt-lat-fundo" onclick="ntLateralAlterna()"></div>${conteudo}</div>`}
let ntPgMenuFecha=null;
function ntPaginaMenu(id,x,y){
  if(!pgAchar(id))return;
  ntPgMenuFecha?.();
  const m=document.createElement('div');m.id='nt_pg_menu';m.className='nt-menu-bloco nt-pg-menu';m.setAttribute('role','menu');m.setAttribute('aria-label','Página');
  m.innerHTML='<button type="button" role="menuitem" data-versoes>Versões</button><button type="button" role="menuitem" data-hist>Histórico</button><button type="button" role="menuitem" data-atalhos>Atalhos</button><button type="button" role="menuitem" data-notion>Atualizar do Notion (.zip)</button><button type="button" role="menuitem" data-padroniza title="Frases do achado viram lista e a conclusão fica dentro do item">Padronizar achado + conclusão</button><button type="button" role="menuitem" data-larga aria-checked="'+(!!pgAchar(id).larga)+'" title="Usa toda a largura da tela nesta página">'+(pgAchar(id).larga?'✓ Largura completa':'Largura completa')+'</button><button type="button" role="menuitem" data-oculta title="Página oculta some da barra lateral, mas abre por link e aparece na busca">'+(pgAchar(id).oculta?'Mostrar na lateral':'Ocultar da lateral')+'</button><button type="button" role="menuitem" data-excluir>Excluir</button>';
  document.body.appendChild(m);
  let popOn=false;
  if(typeof m.showPopover==='function'){try{m.setAttribute('popover','auto');m.showPopover();popOn=true}catch(e){m.removeAttribute('popover')}}
  const fecha=()=>{try{if(popOn&&m.matches(':popover-open'))m.hidePopover()}catch(e){}m.remove();document.removeEventListener('pointerdown',fora,true);document.removeEventListener('keydown',tecla,true);ntPgMenuFecha=null};ntPgMenuFecha=fecha;
  if(popOn)m.addEventListener('toggle',e=>{if(e.newState==='closed'&&ntPgMenuFecha===fecha)fecha()});
  const fora=e=>{if(!m.contains(e.target))fecha()},tecla=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();fecha()}};
  document.addEventListener('pointerdown',fora,true);document.addEventListener('keydown',tecla,true);
  const posiciona=()=>{m.style.left=Math.max(4,Math.min(x,innerWidth-m.offsetWidth-4))+'px';m.style.top=Math.max(4,Math.min(y,innerHeight-m.offsetHeight-4))+'px'};
  m.onclick=e=>{
    if(e.target.closest('[data-versoes]')){fecha();ntHistAbre({pagina:id});return}
    if(e.target.closest('[data-hist]')){fecha();ntHistAbre(NT);return}
    if(e.target.closest('[data-atalhos]')){fecha();ntAtalhosAbre();return}
    if(e.target.closest('[data-notion]')){fecha();ntNotionEscolhe(id);ntPainelAbre(id);return}
    if(e.target.closest('[data-larga]')){fecha();pgMuda(l=>{const x=l.find(y=>y.id===id);if(x){x.larga=!x.larga;x.atualizado=ntAgora()}});ntAplicaLargura();return}
    if(e.target.closest('[data-oculta]')){fecha();pgMuda(l=>{const x=l.find(y=>y.id===id);if(x){x.oculta=!x.oculta;x.atualizado=ntAgora()}});ntLateralPinta();return}
    if(e.target.closest('[data-padroniza]')){fecha();ntPadroniza(id);return}
    if(e.target.closest('[data-excluir]')){m.innerHTML='<span>Excluir esta página?</span><button type="button" data-sim>Excluir</button><button type="button" data-nao>Cancelar</button>';posiciona();m.querySelector('[data-nao]').focus()}
    else if(e.target.closest('[data-sim]')){fecha();ntPaginaExclui(id)}
    else if(e.target.closest('[data-nao]'))fecha();
  };
  posiciona();m.querySelector('button').focus();
}
const NT_ORDEM_ESP='bcbr_nt_ordem_esp';
function ntOrdemEspLer(){try{return JSON.parse(localStorage.getItem(NT_ORDEM_ESP)||'{}')||{}}catch(e){return {}}}
function ntOrdemEspSalva(pasta,ids){try{const m=ntOrdemEspLer();m[pasta||'']=ids;localStorage.setItem(NT_ORDEM_ESP,JSON.stringify(m))}catch(e){}}
document.addEventListener('contextmenu',e=>{if(NTD?.toque||NTT){e.preventDefault();return}const it=e.target.closest?.('#nt_lat .nt-pg-it');if(!it||it.dataset.esp==='1')return;e.preventDefault();ntPaginaMenu(it.dataset.pg,e.clientX,e.clientY)});
document.addEventListener('click',e=>{const al=e.target.closest?.('.nt-pg-it .nt-pg-alca');if(!al||ntEngole)return;const it=al.closest('.nt-pg-it');if(it?.dataset.esp==='1')return;e.preventDefault();const r=al.getBoundingClientRect();ntPaginaMenu(it.dataset.pg,r.left,r.bottom)});
document.addEventListener('keydown',e=>{if(!['Enter',' '].includes(e.key)||!e.target.matches?.('.nt-pg-it .nt-pg-alca'))return;e.preventDefault();e.target.click()});
const NT_SVG_GRIP='<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><circle cx="4" cy="2.5" r=".95" fill="currentColor"/><circle cx="8" cy="2.5" r=".95" fill="currentColor"/><circle cx="4" cy="6" r=".95" fill="currentColor"/><circle cx="8" cy="6" r=".95" fill="currentColor"/><circle cx="4" cy="9.5" r=".95" fill="currentColor"/><circle cx="8" cy="9.5" r=".95" fill="currentColor"/></svg>';
const NT_SVG_MOVER='<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.5 4.2h4l1.3 1.4H13.5v6.7H2.5z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M6.5 9h3.8m-1.4-1.4L10.3 9l-1.4 1.4" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NT_SVG_ABA='<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9.5 3h3.5v3.5M12.8 3.2L7 9M12 9.2v3.3H3.5V4h3.3" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NT_SVG_PIN='<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M5.5 2.5h5l-.8 3.8 1.8 1.9v1.1H8.6V13.5l-.6 1-.6-1V9.3H4.5V8.2l1.8-1.9z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>';
function ntLateralHtml(){
  const filtroRaw=String(NT.latFiltro||'').trim(),filtroN=ntSemAcento(filtroRaw);
  const todas=ntPaginasMeta().filter(p=>p.id!=='notas'),l=todas.filter(p=>!p.oculta).sort(ntPgOrdem);
  const pastasLista=ntPastas(),pastasNome=new Map(pastasLista.map(f=>[f.id,f.titulo||'']));
  const bate=p=>!filtroN||ntSemAcento((p.titulo||'Sem título')+' '+(pastasNome.get(ntPastaDa(p))||'')).includes(filtroN);
  const fix=l.filter(p=>p.fixada&&bate(p)),res=l.filter(p=>!p.fixada&&bate(p));
  const item=p=>`<div class="nt-pg-it${NT.pagina===p.id?' on':''}" data-pg="${esc(p.id)}"><a class="nt-pg-nome" href="${esc(ntAbaUrl(p.id))}" draggable="false" onclick="return ntPgClique(event,'${esc(p.id)}')">${esc(p.titulo||'Sem título')}</a><button type="button" class="nt-pg-mover" title="Mover para…" aria-label="Mover ${esc(p.titulo||'Sem título')} para…" onclick="ntPaginaMoverMenu('${esc(p.id)}')">${NT_SVG_MOVER}</button><button type="button" class="nt-pg-aba" title="Abrir em nova aba" aria-label="Abrir ${esc(p.titulo||'Sem título')} em nova aba" onclick="ntAbaAbre('${esc(p.id)}')">${NT_SVG_ABA}</button><button type="button" class="nt-pg-pin${p.fixada?' on':''}" title="${p.fixada?'Desafixar':'Fixar'}" aria-label="${p.fixada?'Desafixar':'Fixar'} ${esc(p.titulo||'Sem título')}" onclick="ntPaginaFixa('${esc(p.id)}')">${NT_SVG_PIN}</button></div>`;
  const f=NT.pastaForm,form=id=>{
    if(!f||f.id!==id)return '';
    if(f.a==='excluir')return `<div class="nt-pt-form">Excluir pasta? As páginas ficam fora dela. <button type="button" onclick="ntPastaExclui('${esc(id)}')">Excluir</button><button type="button" onclick="NT.pastaForm=null;ntLateralPinta()">Cancelar</button></div>`;
    return `<form class="nt-pt-form" onsubmit="event.preventDefault();ntPastaSalva()"><input class="nt-pt-titulo" data-form-pasta="${esc(id)}" aria-label="Nome da pasta" maxlength="200" required value="${esc(f.rascunho??ntPastas().find(p=>p.id===id)?.titulo??'')}"><button type="submit">Salvar</button><button type="button" onclick="NT.pastaForm=null;ntLateralPinta()">Cancelar</button></form>`;
  };
  const abertas=NT.pastasAbertas instanceof Set?NT.pastasAbertas:ntPastasAbertasInit();
  const norm=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  const pastaLaudos=pastasLista.find(p=>norm(p.titulo)==='laudos');
  const bateEsp=t=>!filtroN||ntSemAcento(t).includes(filtroN);
  const prel=`<div class="nt-pg-it nt-pg-prel${NT.prel?' on':''}" data-pg="${NT_PREL}" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_PREL))}" draggable="false" title="Somente leitura (repositório privado de laudos)" onclick="return ntPrelClique(event)">Preliminares</a></div>`;
  const laudosPg=`<div class="nt-pg-it nt-pg-prel${NT.laudos&&!NT.nl?' on':''}" data-pg="${NT_LAUDOS}" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_LAUDOS))}" draggable="false" title="Banco de laudos (Google Drive)" onclick="return ntLaudosClique(event)">Banco de Laudos</a></div>`;
  const nlPg=`<div class="nt-pg-it nt-pg-prel${NT.laudos&&NT.nl?' on':''}" data-pg="${NT_NLAUDOS}" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_NLAUDOS))}" draggable="false" title="Alterações dos laudos por tema" onclick="return ntLaudosClique(event,true)">Notas Laudos</a></div>`;
  const areasOrd=ntAtlasOrdemAreas();
  const atlasItens=areasOrd.filter(ar=>!filtroN||ntSemAcento('atlas '+ntAtlasNomeArea(ar)+' '+ar).includes(filtroN));
  const atlasCompletoOk=!filtroN||ntSemAcento('atlas completo').includes(filtroN);
  const pastaAtlasHtml=(filtroN&&!atlasCompletoOk&&!atlasItens.length)?'':`<section class="nt-pt nt-pt-atlas" data-pasta="atlas-vivo-pasta"><div class="nt-pt-cab"><button type="button" class="nt-pt-nome" aria-expanded="${!!filtroN||abertas.has('atlas-vivo-pasta')}" onclick="ntPastaAlterna('atlas-vivo-pasta')"><svg class="nt-pt-ch" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Atlas</span><span class="nt-pt-n">${areasOrd.length+1} páginas</span></button></div><div class="nt-pg-lista" data-sec="atlas" data-pasta="atlas-vivo-pasta"${!filtroN&&!abertas.has('atlas-vivo-pasta')?' hidden':''}>${atlasCompletoOk?`<div class="nt-pg-it nt-pg-prel${NT.atlas&&!NT.atlasArea?' on':''}" data-pg="${NT_ATLAS}" data-atlas-area="" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_ATLAS))}" draggable="false" title="Atlas Completo (Organizar aulas e áreas)" onclick="return ntAtlasClique(event,'')">Atlas Completo</a></div>`:''}${atlasItens.map(ar=>`<div class="nt-pg-it nt-pg-prel${NT.atlas&&NT.atlasArea===ar?' on':''}" data-pg="${NT_ATLAS}:${esc(ar)}" data-atlas-area="${esc(ar)}" data-esp="1"><a class="nt-pg-nome" href="${esc(ntAbaUrl(NT_ATLAS))}" draggable="false" onclick="return ntAtlasClique(event,'${esc(ar)}')">${esc(ntAtlasNomeArea(ar))}</a></div>`).join('')}</div></section>`;
  const ordEsp=ntOrdemEspLer();
  const itensDe=(xs,comPrel,pastaId)=>{
    const arr=xs.map(x=>({id:x.id,html:item(x)}));
    if(comPrel){
      const i=xs.findIndex(x=>norm(x.titulo)==='notas usg');
      const esps=[
        bateEsp('preliminares laudos')?{id:NT_PREL,html:prel}:null,
        bateEsp('banco de laudos')?{id:NT_LAUDOS,html:laudosPg}:null,
        bateEsp('notas laudos')?{id:NT_NLAUDOS,html:nlPg}:null
      ].filter(Boolean);
      arr.splice(i<0?arr.length:i+1,0,...esps);
    }
    if(comPrel){
      const ord=ordEsp[pastaId||''];
      if(Array.isArray(ord)&&ord.length){
        const idx=id=>{const k=ord.indexOf(id);return k<0?1e6:k};
        arr.sort((a,b)=>idx(a.id)-idx(b.id));
      }
    }
    return arr.map(x=>x.html).join('');
  };
  const pastas=[...pastasLista].filter(f=>{const t=todas.filter(x=>ntPastaDa(x)===f.id);return !(t.length&&t.every(x=>x.oculta))}).concat([{id:NT_AT_PT,ordem:ntAtlasOrdem()}]).sort(ntPgOrdem).map(p=>{
    if(p.id===NT_AT_PT)return pastaAtlasHtml;
    const itensPasta=res.filter(x=>ntPastaDa(x)===p.id),comPrel=p===pastaLaudos;
    const corpoHtml=itensDe(itensPasta,comPrel,p.id);
    if(filtroN&&!corpoHtml)return '';
    const aberta=!!filtroN||abertas.has(p.id);
    return `<section class="nt-pt" data-pasta="${esc(p.id)}"><div class="nt-pt-cab"><button type="button" class="nt-pt-nome" aria-expanded="${aberta}" onclick="ntPastaAlterna('${esc(p.id)}')"><svg class="nt-pt-ch" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${esc(p.titulo)}</span><span class="nt-pt-n">${(n=>n===1?'1 página':n+' páginas')(todas.filter(x=>!x.oculta&&ntPastaDa(x)===p.id).length)}</span></button><button type="button" class="nt-pt-ic" title="Renomear pasta" aria-label="Renomear pasta" onclick="ntPastaForm('${esc(p.id)}','renomear')"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M11.3 2.3a1.4 1.4 0 0 1 2 2L5.6 12l-2.8.8.8-2.8 7.7-7.7z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" class="nt-pt-ic nt-pt-del" title="Excluir pasta" aria-label="Excluir pasta" onclick="ntPastaForm('${esc(p.id)}','excluir')"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.8 4.2h10.4M6 4.2V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.2m-5.8 0 .6 8.3a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>${form(p.id)}<div class="nt-pg-lista" data-sec="pg" data-pasta="${esc(p.id)}"${!aberta?' hidden':''}>${corpoHtml||'<p class="mut nt-pg-vazio">Pasta vazia</p>'}</div></section>`;
  }).join('');
  const raizHtml=itensDe(res.filter(p=>!ntPastaDa(p)),!pastaLaudos,'');
  return `<div class="nt-lat-topo"><b>Páginas</b><button type="button" class="nt-lat-x" onclick="ntLateralAlterna()" aria-label="Fechar lista de páginas" title="Fechar">${NT_SVG.x}</button></div><div class="nt-lat-acoes"><button type="button" class="nt-pg-novo" onclick="ntPaginaNova()" title="Nova página">+ Página</button><button type="button" class="nt-pg-novo" onclick="ntPastaForm('','criar')" title="Nova pasta">+ Pasta</button><button type="button" class="nt-pg-novo" onclick="ntNotionEscolhe()" title="Importar do Notion" aria-label="Importar do Notion">Notion</button></div><div class="nt-lat-filtro-w"><input type="search" id="nt_lat_filtro" class="nt-lat-filtro" placeholder="Filtrar páginas…" aria-label="Filtrar páginas" autocomplete="off" value="${esc(NT.latFiltro||'')}"><button type="button" class="nt-lat-filtro-x" id="nt_lat_filtro_x" aria-label="Limpar filtro" title="Limpar filtro" onclick="const i=document.getElementById('nt_lat_filtro');NT.latFiltro='';if(i){i.value='';i.focus()}this.hidden=true;ntLateralPinta()"${NT.latFiltro?'':' hidden'}>${NT_SVG.x}</button></div><div class="nt-lat-corpo">${form('')}${fix.length?`<div class="nt-lat-s">Fixadas</div><div class="nt-pg-lista" data-sec="fix">${fix.map(item).join('')}</div>`:''}${(!filtroN||raizHtml)?`<div class="nt-lat-s">Páginas</div><div class="nt-pg-lista" data-sec="pg" data-pasta="">${raizHtml}</div>`:''}<div class="nt-pastas">${pastas}</div>${filtroN&&!fix.length&&!raizHtml&&!pastas?'<p class="mut nt-pg-vazio">Nenhuma página encontrada.</p>':''}</div>`;
}
function ntLateralPinta(){
  if(NTD)return;const el=document.getElementById('nt_lat');if(!el)return;
  const fEl=el.querySelector('#nt_lat_filtro'),focoFiltro=fEl&&document.activeElement===fEl;
  const xEl=el.querySelector('#nt_lat_filtro_x');if(xEl)xEl.hidden=!NT.latFiltro;
  const i=el.querySelector('.nt-pt-titulo'),foco=i&&document.activeElement===i,pos=foco?[i.selectionStart,i.selectionEnd]:null;
  if(i&&NT.pastaForm?.id===i.dataset.formPasta)NT.pastaForm.rascunho=i.value;
  const h=ntLateralHtml();
  if(focoFiltro){
    const corpo=el.querySelector('.nt-lat-corpo'),m=h.match(/<div class="nt-lat-corpo">([\s\S]*)<\/div>$/);
    if(corpo&&m){if(corpo._ultHtml!==m[1]){corpo._ultHtml=m[1];corpo.innerHTML=m[1]}el._ultHtml=h;return}
  }
  if(!foco&&!focoFiltro&&el._ultHtml===h)return;
  el._ultHtml=h;el.innerHTML=h;
  if(foco){const novo=el.querySelector('.nt-pt-titulo');novo?.focus();try{novo?.setSelectionRange(...pos)}catch(e){}}
}
if(typeof document!=='undefined')document.addEventListener('input',e=>{
  if(e.target?.id!=='nt_lat_filtro')return;
  NT.latFiltro=e.target.value;
  const x=document.getElementById('nt_lat_filtro_x');if(x)x.hidden=!NT.latFiltro;
  ntLateralPinta();
});
// Arrastar (mouse: segurando o item e movendo; toque: pela alça ⋮⋮). O alvo é decidido pelo meio das linhas da mesma seção.
let NTD=null,ntEngole=false;
const ntEhEspId=id=>id===NT_PREL||id===NT_LAUDOS||id===NT_NLAUDOS||id===NT_ATLAS||String(id||'').startsWith(NT_ATLAS+':');
function ntArrastoMarca(){
  const d=NTD;if(!d)return null;
  document.querySelectorAll('#nt_lat .alvo-antes,#nt_lat .alvo-depois,#nt_lat .alvo-pasta').forEach(x=>x.classList.remove('alvo-antes','alvo-depois','alvo-pasta'));
  const ehEsp=ntEhEspId(d.id);
  if(!d.pasta&&!ehEsp){
    const el=document.elementFromPoint(d.x,d.y),cab=el?.closest('.nt-pt-cab'),lista=el?.closest('.nt-pg-lista');
    if(cab&&!cab.parentElement.classList.contains('nt-pt-atlas')){const pasta=cab.parentElement.dataset.pasta;cab.classList.add('alvo-pasta');return {pasta}}
    if(lista&&lista.dataset.sec===d.lista.dataset.sec&&!lista.closest('.nt-pt-atlas'))d.destino=lista;else d.destino=d.lista;
  }else if(ehEsp){
    d.destino=d.lista;
  }
  const dest=d.pasta?d.lista:d.destino||d.lista,outros=[...dest.children].filter(x=>x!==d.it&&x.matches(d.pasta?'.nt-pt':'.nt-pg-it'));
  if(!outros.length){dest.classList.add('alvo-pasta');return d.pasta?null:{pasta:dest.dataset.pasta}}
  const ref=outros.find(x=>{const r=x.getBoundingClientRect();return d.y<r.top+r.height/2}),alvo=ref||outros[outros.length-1];
  alvo.classList.add(ref?'alvo-antes':'alvo-depois');return {ref:d.pasta?alvo.dataset.pasta:alvo.dataset.pg,depois:!ref,...(!d.pasta&&dest.dataset.sec!=='fix'?{pasta:dest.dataset.pasta}:{})};
}
function ntArrastoFim(aplica){
  if(typeof document!=='undefined')document.removeEventListener('touchmove',ntToqueMoveAtivo,{passive:false});
  const d=NTD;if(!d)return;NTD=null;
  d.it.classList.remove('arrastando');document.querySelectorAll('#nt_lat .alvo-antes,#nt_lat .alvo-depois,#nt_lat .alvo-pasta').forEach(x=>x.classList.remove('alvo-antes','alvo-depois','alvo-pasta'));
  if(d.ativo){ntEngole=true;setTimeout(()=>{ntEngole=false},100);if(aplica&&d.alvo){
    if(d.pasta)ntPastaMove(d.id,d.alvo.ref,d.alvo.depois);
    else{
      const dest=d.destino||d.lista,ehEsp=ntEhEspId(d.id);
      if(ehEsp||dest.querySelector('[data-esp="1"]')){
        const ids=[...dest.querySelectorAll(':scope > .nt-pg-it')].map(el=>el.dataset.pg).filter(x=>x&&x!==d.id);
        let idx=d.alvo.ref?ids.indexOf(d.alvo.ref):ids.length;if(idx<0)idx=ids.length;else if(d.alvo.depois)idx++;
        ids.splice(idx,0,d.id);ntOrdemEspSalva(dest.dataset.pasta||'',ids);
        if(ehEsp)ntLateralPinta();
        else{
          const normIds=ids.filter(x=>!ntEhEspId(x)),pos=normIds.indexOf(d.id);
          const refN=pos>0?normIds[pos-1]:normIds[pos+1]||null;
          ntPaginaMove(d.id,refN,pos>0,d.alvo.pasta);
        }
      }else ntPaginaMove(d.id,d.alvo.ref,d.alvo.depois,d.alvo.pasta);
    }
  }else ntLateralPinta()}
}
document.addEventListener('pointerdown',e=>{
  const it=e.target.closest?.('.nt-pg-it,.nt-pt-cab');if(!it||(e.pointerType==='mouse'&&e.button!==0)||e.target.closest('button:not(.nt-pt-nome),input,select')||(it.closest('.nt-pt-atlas')&&!it.matches('.nt-pt-cab')))return;
  if(e.pointerType!=='mouse')return;
  const pasta=it.matches('.nt-pt-cab'),linha=pasta?it.parentElement:it;
  NTD={it:linha,pasta,id:pasta?linha.dataset.pasta:it.dataset.pg,lista:linha.parentElement,x0:e.clientX,y0:e.clientY,x:e.clientX,y:e.clientY,pid:e.pointerId,ativo:false,alvo:null};
});
document.addEventListener('pointermove',e=>{
  const d=NTD;if(!d||e.pointerId!==d.pid)return;
  if(!d.it.isConnected){NTD=null;return}
  if(!d.ativo){if(Math.hypot(e.clientX-d.x0,e.clientY-d.y0)<5)return;d.ativo=true;d.it.classList.add('arrastando');try{getSelection().removeAllRanges()}catch(x){}}
  e.preventDefault();d.x=e.clientX;d.y=e.clientY;ntArrastoRola(d);d.alvo=ntArrastoMarca();
},{passive:false});
document.addEventListener('pointerup',e=>{if(NTD&&e.pointerId===NTD.pid)ntArrastoFim(true)});
document.addEventListener('pointercancel',e=>{if(NTD&&e.pointerId===NTD.pid)ntArrastoFim(false)});
document.addEventListener('click',e=>{if(ntEngole){ntEngole=false;e.stopPropagation();e.preventDefault()}},true);
document.addEventListener('selectstart',e=>{if(NTD?.ativo)e.preventDefault()});
// 2.13.4: perto da borda da lateral, a lista rola sozinha enquanto arrasta
function ntArrastoRola(d){const lat=document.getElementById('nt_lat');if(!lat)return;const r=lat.getBoundingClientRect();if(d.y<r.top+40)lat.scrollTop-=14;else if(d.y>r.bottom-40)lat.scrollTop+=14}
// 2.13.4: no celular, segurar a página ou a pasta um instante (0,35 s) e arrastar; segurar e soltar sem mover abre o menu da página
let NTT=null;
function ntToqueMoveAtivo(e){
  const t=e.touches[0];if(!t||!NTD?.toque)return;
  e.preventDefault();NTD.x=t.clientX;NTD.y=t.clientY;ntArrastoRola(NTD);NTD.alvo=ntArrastoMarca();
}
document.addEventListener('touchstart',e=>{
  if(e.touches.length!==1)return;const t=e.touches[0],it=e.target.closest?.('#nt_lat .nt-pg-it,#nt_lat .nt-pt-cab');
  if(!it||e.target.closest('button:not(.nt-pt-nome),input,select')||(it.closest('.nt-pt-atlas')&&!it.matches('.nt-pt-cab')))return;
  const pasta=it.matches('.nt-pt-cab'),linha=pasta?it.parentElement:it;
  if(NTT)clearTimeout(NTT.timer);
  NTT={x0:t.clientX,y0:t.clientY,timer:setTimeout(()=>{if(!NTT||!linha.isConnected)return;
    NTD={it:linha,pasta,id:pasta?linha.dataset.pasta:linha.dataset.pg,lista:linha.parentElement,x0:NTT.x0,y0:NTT.y0,x:NTT.x0,y:NTT.y0,pid:'toque',ativo:true,alvo:null,toque:true};
    document.addEventListener('touchmove',ntToqueMoveAtivo,{passive:false});
    linha.classList.add('arrastando');try{navigator.vibrate?.(15);getSelection().removeAllRanges()}catch(x){}},350)};
},{passive:true});
document.addEventListener('touchmove',e=>{
  const t=e.touches[0];if(!t||NTD?.toque)return;
  if(NTT&&Math.hypot(t.clientX-NTT.x0,t.clientY-NTT.y0)>8){clearTimeout(NTT.timer);NTT=null}
},{passive:true});
function ntToqueFim(ok){
  if(NTT){clearTimeout(NTT.timer);NTT=null}
  document.removeEventListener('touchmove',ntToqueMoveAtivo,{passive:false});
  const d=NTD;if(!d?.toque)return;
  const parado=Math.hypot(d.x-d.x0,d.y-d.y0)<8,r=d.it.getBoundingClientRect();
  ntArrastoFim(ok&&!parado);
  if(ok&&parado&&!d.pasta&&d.it.dataset.esp!=='1'&&typeof ntPaginaMenu==='function')ntPaginaMenu(d.id,r.left+12,r.bottom)
}
document.addEventListener('touchend',()=>ntToqueFim(true));document.addEventListener('touchcancel',()=>ntToqueFim(false));

// ===== Painel de atalhos (Ctrl+/): só o que existe de fato na aba =====
const NT_ATALHOS=[
  ['Formatar o texto selecionado (ou o que for digitado)',[[['Ctrl+B'],'Negrito'],[['Ctrl+I'],'Itálico'],[['Ctrl+U'],'Sublinhado'],[['Ctrl+Shift+S'],'Tachado'],
    [['Ctrl+K'],'Link: abre um campo (Enter aplica, Esc cancela, vazio remove)'],[['Ctrl+Shift+H'],'Aplica a cor padrão (★ na paleta de cores); sem padrão, fundo amarelo; de novo, remove'],
    [['**texto**','*texto*','~~texto~~'],'Digitar assim vira negrito, itálico, tachado'],[['Ctrl+clique'],'Abre o link do texto'],[['Barra de cima'],'B I U S, cor/realce (★ marca a cor padrão do Ctrl+Shift+H), frases, histórico e Atalhos (botões acesos = ativo)']]],
  ['Criar blocos',[[['/'],'Menu de blocos: Título 1/2/3, Texto, Toggle, Lista, Lista numerada, Checklist, Citação, Destaque, Divisória, Imagem, Página (↑ ↓ escolhem, Enter aplica, Esc fecha)'],
    [['> '],'Toggle'],[['# ','## ','### '],'Título 1, 2, 3'],[['- ','* ','+ '],'Lista com marcadores'],[['1. '],'Lista numerada'],[['[] '],'Checklist'],[['---'],'Divisória'],
    [['Ctrl+Alt+1/2/3'],'Título 1, 2, 3'],[['Ctrl+Alt+0'],'Texto comum'],[['Ctrl+Shift+8'],'Lista com marcadores'],[['Ctrl+Shift+7'],'Lista numerada'],[['Ctrl+Shift+9'],'Checklist'],[['Ctrl+Shift+B'],'Citação'],[['Alt+A'],'Novo toggle no topo (também o botão +)']]],
  ['Mover e aninhar',[[['Tab'],'Entra no toggle anterior; depois de outro bloco (texto, título, imagem…) recua um nível, como filho dele (no máximo 1 nível abaixo do anterior); em lista, aninha o item. O 1º item de uma lista logo depois de um toggle entra no toggle'],
    [['Shift+Tab'],'Tira um nível de recuo; sem recuo, sai do toggle; em lista, desaninha. Item de lista de nível mais alto dentro de um toggle sai para depois dele'],
    [['⋮⋮'],'Alça à esquerda do bloco: arrastar muda a ordem; clicar/tocar abre Subir, Descer, Entrar, Sair, Apagar'],[['▶'],'Abre/fecha o toggle (o estado fica neste aparelho)'],[['Ctrl+Alt+T'],'Abre/fecha todos os toggles da página'],[['Ctrl+Enter'],'Abre/fecha o toggle onde está o cursor']]],
  ['Selecionar blocos',[[['Arrastar por fora do texto'],'Desenha um retângulo: cada célula (frase, imagem, item de lista) que ele cruza fica selecionada, em qualquer nível; o toggle inteiro só quando passa pela linha do título (no toque não há retângulo)'],[['Delete','Backspace'],'Apaga o grupo de uma vez'],[['Ctrl+C','Ctrl+X'],'Copia ou recorta o grupo'],[['Tab','Shift+Tab'],'O grupo entra no toggle de cima, recua ou sai do toggle (como com o cursor, bloco a bloco quando os níveis são misturados)'],[['⋮⋮'],'Arrastar a alça de um bloco do grupo move o grupo todo'],[['Esc','clique'],'Limpa a seleção']]],
  ['Buscar',[[['Ctrl+F'],'Busca nesta página (na aba Notas): destaca tudo, mostra n/total; Enter e Shift+Enter navegam, Esc fecha; abre os toggles fechados'],[['Alt+K'],'Ir para página (Quick Switcher estilo Notion)'],[['Ctrl+P'],'Busca global em qualquer aba: páginas, questões, flashcards, tarefas, calendário, laudos'],[['Ctrl+K'],'Busca global (dentro do texto das Notas, Ctrl+K continua sendo link)']]],
  ['Lembretes, frases e histórico',[[['@'],'Lembrete: Hoje, Amanhã, dia da semana, dd/mm, dd/mm hh:mm. Vira um chip e uma tarefa do plano; clique no chip para mudar a data; apagar o chip não apaga a tarefa'],[['/ Frase'],'Insere uma frase-padrão salva (filtre digitando, Enter insere)'],[['✚ Frase'],'Salva o texto selecionado como frase-padrão'],[['📋'],'Renomear e apagar frases'],[['🕘 Histórico'],'Versões anteriores (precisa de internet): ver, restaurar a página ou um bloco como edição nova']]],
  ['Imagem',[[['Ctrl+V'],'Cola a imagem no cursor (reduz e envia)'],[['Arrastar arquivo'],'Solta a imagem no texto'],[['/ Imagem'],'Escolhe um arquivo'],[['Duplo clique na imagem'],'Abre a imagem grande (zoom, arrastar, Esc fecha). Backspace/Delete ou o menu do bloco apaga']]],
  ['Páginas',[[['☰'],'Passar o mouse mostra a lista de páginas por cima do texto (some ao sair); clicar fixa, clicar de novo solta. Arrastar a margem direita da lista muda a largura (duplo clique volta ao padrão)'],[['+ Nova página'],'Cria e abre uma página'],[['/ Página'],'Cria uma página e coloca um link para ela no ponto do cursor'],
    [['Clicar na página'],'Abre no painel grande, com o mesmo editor e a mesma barra'],[['Segurar e arrastar'],'Muda a ordem das páginas e das pastas, Atlas incluído (no celular, segure um instante antes de arrastar)'],[['📌'],'Fixa ou desafixa'],[['Esc','✕','clique fora'],'Fecha o painel e salva'],[['↗','Ctrl+clique','clique do meio'],'Abre a página (ou as Notas) em outra aba do navegador: várias páginas ao mesmo tempo, o que se escreve numa aparece na outra'],[['🗑'],'Exclui a página (pede confirmação)']]],
  ['Geral',[[['Ctrl+Z'],'Desfazer'],[['Ctrl+Y','Ctrl+Shift+Z'],'Refazer'],[['Ctrl+/'],'Abre/fecha este painel'],[['Esc'],'Fecha este painel']]],
];
const ntAtalhosAberto=()=>!!document.getElementById('nt_atalhos');
function ntAtalhosAbre(){
  if(ntAtalhosAberto())return;
  const ov=document.createElement('div'),ant=document.activeElement;ov.id='nt_atalhos';ov.className='nt-atalhos';ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-label','Atalhos das Notas');
  ov.innerHTML=`<div class="nt-atalhos-c"><div class="nt-atalhos-t"><b>Atalhos e funções das Notas</b><button type="button" aria-label="Fechar">${NT_SVG.x}</button></div><div class="nt-atalhos-l">${NT_ATALHOS.map(([g,l])=>`<h3>${esc(g)}</h3>${l.map(([k,d])=>`<div class="nt-at-r"><span class="nt-at-k">${k.map(x=>`<kbd>${esc(x)}</kbd>`).join(' ')}</span><span>${esc(d)}</span></div>`).join('')}`).join('')}</div></div>`;
  ov.addEventListener('click',e=>{if(e.target===ov||e.target.closest('.nt-atalhos-t button'))ntAtalhosFecha()});
  ov._ant=ant;document.body.appendChild(ov);ov.querySelector('.nt-atalhos-t button').focus();
}
function ntAtalhosFecha(){const ov=document.getElementById('nt_atalhos');if(!ov)return;ov.remove();try{ov._ant?.focus?.()}catch(e){}}
document.addEventListener('keydown',e=>{
  if(tela!=='notas'&&!NP)return;
  if((e.ctrlKey||e.metaKey)&&(e.key==='/'||e.code==='Slash'||e.code==='IntlRo')){e.preventDefault();e.stopPropagation();ntAtalhosAberto()?ntAtalhosFecha():ntAtalhosAbre();return}
  if(e.key!=='Escape')return;
  if(ntSelMenuFecha){e.preventDefault();e.stopPropagation();ntSelMenuFecha();return}
  if(ntAtalhosAberto()){e.preventDefault();e.stopPropagation();ntAtalhosFecha();return}
  const modal=[...document.querySelectorAll('.nt-modal')].pop();if(modal){e.preventDefault();e.stopPropagation();ntModalFecha(modal);return}   // histórico, frases e busca global: Esc fecha a de cima
  if(document.querySelector('.nt-lemb-pop'))return;
  const bs=[NP,NT].find(x=>x?.ed&&x.el?.isConnected&&ntBselPos(x.ed.state).length);if(bs){e.preventDefault();e.stopPropagation();bs.ed.view.dispatch(ntBselMeta(bs.ed.state.tr,[]));return}   // Esc limpa a seleção de blocos
  const bb=[NP,NT].find(x=>x?.buscaEl);if(bb){e.preventDefault();e.stopPropagation();ntBuscaFecha(bb);return}   // Esc fecha a busca da página
  if(NT.atlas&&document.querySelector('.nt-busca')&&NT._atlasMod?.fecharBuscaAtlas){e.preventDefault();e.stopPropagation();NT._atlasMod.fecharBuscaAtlas();return}
  if(e.target.closest?.('.nt-link'))return;   // o campo do link trata o próprio Esc
  if(document.querySelector('.nt-slash'))return;   // o menu "/" trata o Esc
  const pal=document.querySelector('.nt-paleta:not([hidden])');if(pal){e.preventDefault();e.stopPropagation();pal.hidden=true;return}
  if(NTD){e.stopPropagation();ntArrastoFim(false);return}
  if(NP){e.preventDefault();e.stopPropagation();ntPeekFecha();return}   // 1.77: Esc fecha o painel flutuante da página
},true);
// Clicar fora fecha o menu da alça e a paleta de cores.
document.addEventListener('pointerdown',e=>{
  for(const c of [NT,NP,NT._atlasEdAtivo]){
    if(c?.menuEl&&!c.menuEl.hidden&&!e.target.closest?.('.nt-menu-bloco,.nt-alca')){try{if(c.menuEl._popover&&typeof c.menuEl.hidePopover==='function'&&c.menuEl.matches(':popover-open'))c.menuEl.hidePopover()}catch(x){}c.menuEl.hidden=true;c.menuEl._popover=false}
    const pal=c?.barra?.querySelector('.nt-paleta');if(pal&&!pal.hidden&&!e.target.closest?.('.nt-paleta,[data-m="cor"]'))pal.hidden=true;
  }
});
window.addEventListener('beforeunload',()=>ntAntes());
document.addEventListener('visibilitychange',()=>{if(document.hidden)ntAntes()});

/* 1.1.2: no celular a barra das Notas some ao rolar para baixo e volta ao rolar para cima (sem mexer enquanto edita) */
(function(){let y=window.scrollY||0,q=0;window.addEventListener('scroll',()=>{if(q)return;q=requestAnimationFrame(()=>{q=0;const t=document.querySelector('.nt-topo'),n=window.scrollY||0,d=n-y;if(!t||!window.matchMedia('(max-width:600px)').matches){y=n;return}if(Math.abs(d)<6)return;y=n;const ed=document.activeElement&&document.activeElement.closest&&document.activeElement.closest('.nt-ed,[contenteditable="true"]');t.classList.toggle('nt-oculta',d>0&&n>80&&!ed)})},{passive:true})})();

/* 1.84.0: celular — editor focado: barra de abas some e a barra de formatação gruda acima do teclado (visualViewport) */
typeof window!=='undefined'&&typeof matchMedia==='function'&&typeof document!=='undefined'&&document.documentElement&&(function(){
  const mq=matchMedia('(max-width:600px)'),mqKb=matchMedia('(max-width:700px)'),vv=window.visualViewport,R=document.documentElement;
  const campo=el=>!!(el&&el.closest&&el.closest('.nt-ed,[contenteditable="true"],#nt_titulo,input.nt-fr-q,.nt-link-in,.nt-busca-in,#nt_lat_filtro'));
  const kb=()=>{
    if(!vv){document.body.classList.remove('nt-teclado-on');return}
    const ori=innerWidth>innerHeight?'h':'v';
    if(kb._ori!==ori){kb._ori=ori;kb._baseH=innerHeight}
    if(!campo(document.activeElement)||innerHeight>(kb._baseH||0))kb._baseH=Math.max(kb._baseH||0,innerHeight);
    const refH=Math.max(kb._baseH||innerHeight,innerHeight);
    const k=mq.matches?Math.max(0,Math.round(innerHeight-vv.height-vv.offsetTop)):0;
    R.style.setProperty('--kb',k+'px');R.style.setProperty('--navh',mq.matches&&!k?'calc(64px + env(safe-area-inset-bottom,0px))':'0px');
    const tecOn=!!(mqKb.matches&&(refH-vv.height>120)&&campo(document.activeElement)&&document.body.contains(document.activeElement));
    document.body.classList.toggle('nt-teclado-on',tecOn);
  };   // 1.85.0: a barra de abas nunca some; com o teclado do iOS (k>0) ela fica atras dele, no Android (k=0) a formatacao sobe acima dela

  const marca=()=>document.body.classList.toggle('ed-foco',mq.matches&&campo(document.activeElement)&&document.body.contains(document.activeElement)&&!document.activeElement.closest('.nt-pan'));
  let t=0;
  document.addEventListener('focusin',()=>{clearTimeout(t);marca();kb()});
  document.addEventListener('focusout',()=>{clearTimeout(t);t=setTimeout(()=>{const a=document.activeElement;if(a&&a.closest&&a.closest('.nt-barra'))return;marca();kb()},250)});
  if(vv){vv.addEventListener('resize',kb);vv.addEventListener('scroll',kb)}
  mq.addEventListener?.('change',()=>{marca();kb()});
  mqKb.addEventListener?.('change',kb);
})();

// 1.86.0: troca de pagina nas Notas com fade curto (150 ms); respeita prefers-reduced-motion
(function(){
  if(typeof ntPainelAbre!=='function'||typeof matchMedia!=='function')return;
  const orig=ntPainelAbre;let tm=0;
  ntPainelAbre=function(id){
    try{
      const c=document.querySelector('.nt-conteudo');
      if(c&&id&&id!==NT.pagina&&!matchMedia('(prefers-reduced-motion: reduce)').matches){c.classList.remove('nt-troca');void c.offsetWidth;c.classList.add('nt-troca');clearTimeout(tm);tm=setTimeout(()=>document.querySelector('.nt-conteudo')?.classList.remove('nt-troca'),220)}
    }catch(e){}
    return orig.apply(this,arguments);
  };
})();