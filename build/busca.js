// Busca global (1.42): Ctrl+P (e Ctrl+K fora do texto das Notas) em qualquer aba. Procura em blocos das Notas, páginas, tarefas, eventos do calendário,
// questões, laudos dos Preliminares (1.54.0, só em memória: ver prelBuscaLaudos) e, se o app tiver, Resumos (função global resumosBusca() -> [{id,titulo,texto,abre}]). Busca própria: sem acento, minúsculas, por palavras.
// Ranking = relevância x frecência. A frecência vem de contadores LOCAIS (localStorage bcbr_busca_freq): só quantas vezes e quando, nunca o conteúdo.
const BG_FREQ='bcbr_busca_freq',BG_POR_TIPO=12,BG_LAUDOS=20,BG_PG_CACHE='notas:busca:v1';
const BG_TIPOS=[['pagina','Páginas'],['questao','Questões'],['flashcard','Flashcards'],['banco_laudo','Banco de Laudos'],['laudo','Preliminares'],['tarefa','Tarefas'],['evento','Calendário'],['resumo','Resumos'],['nota','Notas']];
function bgFreqLer(){try{const o=JSON.parse(localStorage.getItem(BG_FREQ)||'{}');return o&&typeof o==='object'&&!Array.isArray(o)?o:{}}catch(e){return {}}}
function bgFreqConta(chave){
  const f=bgFreqLer(),x=f[chave]||{n:0,t:0};f[chave]={n:x.n+1,t:Date.now()};
  const ks=Object.keys(f);if(ks.length>300)ks.sort((a,b)=>f[a].t-f[b].t).slice(0,ks.length-300).forEach(k=>delete f[k]);
  try{localStorage.setItem(BG_FREQ,JSON.stringify(f))}catch(e){}
}
// 1 sem uso; cresce com o log do número de usos e cai pela metade a cada 14 dias sem uso.
const bgFrecencia=(x,agora)=>x?1+Math.log2(1+(x.n||0))*Math.pow(.5,Math.max(0,agora-(x.t||0))/(14*864e5)):1;
const bgTokens=q=>ntNorma(q).split(/\s+/).filter(Boolean);
// Cada palavra digitada precisa aparecer (no título vale mais; começo de palavra vale mais). 0 = não casa.
function bgPontua(tokens,d){
  let s=0;
  for(const t of tokens){
    if(d.tn.includes(t))s+=(d.tn.startsWith(t)||d.tn.includes(' '+t))?5:3;
    else if(d.cn.includes(t))s+=d.cn.includes(' '+t)?2:1;
    else return 0;
  }
  return s;
}
// Resultados: [{d,s}] por tipo na ordem de BG_TIPOS, até BG_POR_TIPO cada. Sem texto: os usados recentemente.
function bgBusca(q,docs,freq,agora=Date.now()){
  const tokens=bgTokens(q);
  if(!tokens.length)return docs.filter(d=>freq[d.chave]).sort((a,b)=>freq[b.chave].t-freq[a.chave].t).slice(0,10).map(d=>({d,s:0}));
  const por={};
  for(const d of docs){const s=bgPontua(tokens,d);if(s)(por[d.tipo]??=[]).push({d,s:s*bgFrecencia(freq[d.chave],agora)})}
  return BG_TIPOS.flatMap(([t])=>(por[t]||[]).sort((a,b)=>b.s-a.s).slice(0,BG_POR_TIPO));
}
// Texto corrido de um nó do ProseMirror (JSON).
function bgTextoNo(n){
  if(!n)return '';if(typeof n.text==='string')return n.text;
  const f=n.content||[];return f.map(bgTextoNo).join(f.some(x=>x.text!==undefined)?'':' ');
}
const bgEsc=s=>esc(String(s));
let bgViva=null;   // função da janela aberta, chamada pelo download dos laudos a cada par (status "carregando laudos N/M" e resultados novos)
// Laudos dos Preliminares: acesso · exame · data; o trecho vem do definitivo (ou do preliminar se a palavra só está nele). Não entram na frecência (guardaria o número do acesso).
function bgLaudos(q){
  const b=prelBuscaLaudos(q,BG_LAUDOS),rot={definitivo:'Definitivo',preliminar:'Preliminar',ambos:'Preliminar e definitivo'};
  return b.lista.map(r=>({s:0,d:{tipo:'laudo',id:r.ac,chave:'laudo:'+r.ac,titulo:r.ac+' · '+(r.i.exame||'Sem nome')+' · '+prelData(r.i.data),sub:'Preliminares · '+rot[r.onde],corpo:r.x.t,tn:'',cn:r.x.n,abre:()=>prelIrLaudo(r.ac,b.tk,r.onde)}}));
}
const bgArea=q=>typeof AREA_BY!=='undefined'?AREA_BY[q._a]?.nome:'';
let bgPgIdx={},bgPgCarregado=false,bgPgHidratando=null,bgPgStatus='',bgPgTimer=null;
const bgPgTexto=doc=>(doc?.blocos||[]).map(b=>bgTextoNo(b.conteudo)).join(' ').replace(/\s+/g,' ').trim();
function bgPgSalvaCache(){
  if(typeof SyncNotas==='undefined'||!SyncNotas?.cacheGravar)return;
  if(bgPgTimer)clearTimeout(bgPgTimer);
  bgPgTimer=setTimeout(()=>{bgPgTimer=null;try{SyncNotas.cacheGravar(BG_PG_CACHE,bgPgIdx)}catch(e){}},800);
}
function bgPgAtualiza(p,sha){
  if(!p||!p.id)return;
  if(p.excluida){if(bgPgIdx[p.id]){delete bgPgIdx[p.id];bgPgSalvaCache()}return}
  if(!p.doc)return;
  bgPgIdx[p.id]={sha:sha||p.sha||bgPgIdx[p.id]?.sha||'',atualizado:p.atualizado||bgPgIdx[p.id]?.atualizado||'',titulo:p.titulo||'Sem título',pasta:p.pasta||'',oculta:!!p.oculta,mae:p.origem?.mae||bgPgIdx[p.id]?.mae||'',txt:bgPgTexto(p.doc)};
  bgPgSalvaCache();
}
function bgTrilhaPagina(p,pgMap,pastas){
  const anc=[],vistos=new Set([p.id]);
  let cur=p,raiz=p;
  for(let i=0;i<6;i++){
    const maeId=cur?.origem?.mae||bgPgIdx[cur?.id]?.mae;
    if(!maeId||vistos.has(maeId))break;
    vistos.add(maeId);
    const m=pgMap.get(maeId)||bgPgIdx[maeId];
    if(!m)break;
    anc.unshift(m.titulo||'Sem título');
    raiz=m;cur=m;
  }
  const pastaId=raiz?.pasta??p.pasta??bgPgIdx[p.id]?.pasta??'';
  const pastaNome=pastas?.find(f=>f.id===pastaId)?.titulo||'';
  return [pastaNome,...anc].filter(Boolean).join(' › ')||'Notas';
}
function bgPgSincronizaMeta(){
  const metas=typeof SyncNotas!=='undefined'&&SyncNotas?.paginasMeta?SyncNotas.paginasMeta():(typeof ntPaginas==='function'?ntPaginas():[]);
  const abertas=typeof ntPaginas==='function'?ntPaginas():[];
  const abMap=new Map(abertas.map(p=>[p.id,p]));
  const ids=new Set(metas.map(m=>m.id));
  if(metas.length&&(typeof SyncNotas==='undefined'||SyncNotas?.estado?.().indiceConhecido!==false)){
    let apagou=false;
    for(const id of Object.keys(bgPgIdx))if(!ids.has(id)){delete bgPgIdx[id];apagou=true}
    if(apagou)bgPgSalvaCache();
  }
  const faltam=[];
  for(const m of metas){
    const ab=abMap.get(m.id);
    if(ab?.doc){bgPgAtualiza(ab,m.sha);continue}
    const cur=bgPgIdx[m.id];
    if(cur){cur.titulo=m.titulo||cur.titulo;cur.pasta=m.pasta??cur.pasta;cur.oculta=!!m.oculta}
    const desatualizado=!cur||(m.sha&&cur.sha!==m.sha)||(!m.sha&&m.atualizado&&cur.atualizado!==m.atualizado);
    if(desatualizado)faltam.push(m);
  }
  return faltam;
}
async function bgPgHidrata(){
  if(bgPgHidratando)return bgPgHidratando;
  bgPgHidratando=(async()=>{
    try{
      if(!bgPgCarregado){
        bgPgCarregado=true;
        const c=typeof SyncNotas!=='undefined'&&SyncNotas?.cacheLer?await SyncNotas.cacheLer(BG_PG_CACHE):null;
        if(c&&typeof c==='object')bgPgIdx={...c,...bgPgIdx};
      }
      if(typeof SyncNotas!=='undefined'&&SyncNotas?.paginasMeta&&!SyncNotas.paginasMeta().length&&SyncNotas.listarPaginasCache){
        await SyncNotas.listarPaginasCache().catch(()=>{});
      }
      bgViva?.();
      const faltam=bgPgSincronizaMeta();
      if(!faltam.length){bgPgStatus='';return}
      const rede=[];
      for(const m of faltam){
        const c=typeof SyncNotas!=='undefined'&&SyncNotas?.lerCachePagina?await SyncNotas.lerCachePagina(m.id):null;
        if(c?.p?.doc&&(!m.sha||c.sha===m.sha)){bgPgAtualiza(c.p,c.sha||m.sha)}
        else rede.push(m);
      }
      if(rede.length)bgViva?.();
      let feito=0,idx=0;
      const worker=async()=>{
        while(idx<rede.length){
          if(typeof BCBR!=='undefined'&&BCBR?.cotaBaixa?.())break;
          const m=rede[idx++];
          bgPgStatus=`indexando páginas ${feito}/${rede.length}`;bgViva?.();
          try{
            const r=typeof SyncNotas!=='undefined'&&SyncNotas?.baixarPaginaParaIndice?await SyncNotas.baixarPaginaParaIndice(m.id):null;
            if(r?.p?.doc)bgPgAtualiza(r.p,r.sha||m.sha);
          }catch(e){if(e?.limite||e?.status===403||e?.status===429)break}
          feito++;bgPgStatus=`indexando páginas ${feito}/${rede.length}`;bgViva?.();
        }
      };
      if(rede.length)await Promise.all([worker(),worker(),worker(),worker()]);
    }finally{bgPgStatus='';bgPgHidratando=null;bgViva?.()}
  })();
  return bgPgHidratando;
}
if(typeof window!=='undefined')window.bgSyncNotifica=(id,p)=>{if(id&&p)bgPgAtualiza(p,p.sha);else bgPgHidrata().catch(()=>{})};
const bgBL={pronto:false,carregando:null,docs:[]};
let bgBlStatus='';
function bgBancoLaudosTexto(r){
  const ps=(r.pars||[]).map(x=>typeof x==='string'?x:(x?.t||x?.texto||'')).join(' ');
  return [r.titulo,r.exame,r.resumo,r.conclusao,ps].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
}
function bgBancoLaudosDocs(regs){
  return (regs||[]).filter(r=>r&&!r.apagado&&!r.lixeira).map(r=>{
    const tit=String(r.titulo||r.exame||r.accOriginal||r.acc||'Laudo').trim();
    const acc=String(r.accOriginal||r.acc||'');
    const sub=['Banco de Laudos',r.mod,r.data,acc].filter(Boolean).join(' · ');
    const corpo=bgBancoLaudosTexto(r);
    return {tipo:'banco_laudo',id:r.acc||acc,chave:'banco_laudo:'+(r.acc||acc),titulo:tit,sub,corpo,tn:ntNorma(tit),cn:ntNorma([tit,r.mod,r.exame,r.orgao,acc,corpo].filter(Boolean).join(' ')),abre:()=>bgIrBancoLaudos(acc||tit)};
  });
}
async function bgBancoLaudosCarrega(){
  if(bgBL.pronto)return bgBL.docs;
  if(bgBL.carregando)return bgBL.carregando;
  if(typeof indexedDB==='undefined'){bgBL.pronto=true;return bgBL.docs}
  bgBL.carregando=(async()=>{
    try{
      bgBlStatus='carregando Banco de Laudos';bgViva?.();
      const regs=await new Promise(ok=>{
        let novo=false;
        const req=indexedDB.open('bancoLaudosApp',1);
        req.onupgradeneeded=e=>{novo=true;try{e.target.transaction.abort()}catch(x){}};
        req.onerror=()=>ok([]);
        req.onsuccess=()=>{
          const db=req.result;
          if(novo||!db.objectStoreNames.contains('laudos')){try{db.close()}catch(x){}ok([]);return}
          try{
            const tx=db.transaction('laudos','readonly'),all=tx.objectStore('laudos').getAll();
            all.onsuccess=()=>{try{db.close()}catch(x){}ok(all.result||[])};
            all.onerror=()=>{try{db.close()}catch(x){}ok([])};
          }catch(x){try{db.close()}catch(e){}ok([])}
        };
      });
      bgBL.docs=bgBancoLaudosDocs(regs);
      bgBL.pronto=true;
    }catch(e){bgBL.pronto=true}
    finally{bgBlStatus='';bgBL.carregando=null;bgViva?.()}
    return bgBL.docs;
  })();
  return bgBL.carregando;
}
if(typeof window!=='undefined')window.bgBancoLaudosInvalida=()=>{bgBL.pronto=false;bgBL.docs=[]};
function bgDocs(){
  const docs=[],add=(tipo,id,titulo,corpo,abre,sub)=>{titulo=String(titulo||'').trim();corpo=String(corpo||'');docs.push({tipo,id,chave:tipo+':'+id,titulo,sub:sub||'',corpo,tn:ntNorma(titulo),cn:ntNorma(corpo),abre})};
  const d=typeof SM!=='undefined'?SM.d:null;
  for(const b of []){
    const txt=bgTextoNo(b.conteudo).trim();if(!txt)continue;
    const sum=b.conteudo?.type==='details'?bgTextoNo(b.conteudo.content?.find(x=>x.type==='detailsSummary')).trim():'';
    add('nota',b.id,sum||txt.slice(0,70),txt,()=>bgIrNota(b.id));
  }
  const metas=typeof SyncNotas!=='undefined'&&SyncNotas?.paginasMeta?SyncNotas.paginasMeta():[];
  const abertas=typeof ntPaginas==='function'?ntPaginas():[];
  const pgMap=new Map();
  for(const m of metas)pgMap.set(m.id,m);
  for(const p of abertas)pgMap.set(p.id,{...pgMap.get(p.id),...p});
  for(const [id,idx] of Object.entries(bgPgIdx))if(!pgMap.has(id)&&!metas.length)pgMap.set(id,{id,...idx});
  for(const p of pgMap.values()){
    const idx=bgPgIdx[p.id];
    const titulo=p.titulo||idx?.titulo||'Sem título';
    const corpo=p.doc?bgPgTexto(p.doc):(idx?.txt||'');
    const trilha=bgTrilhaPagina(p,pgMap,d?.notasPaginas?.pastas);
    docs.push({tipo:'pagina',id:p.id,chave:'pagina:'+p.id,titulo,sub:trilha,corpo,tn:ntNorma(titulo),cn:ntNorma(corpo+' '+trilha),abre:qStr=>bgIrPagina(p.id,qStr)});
  }
  for(const t of d?.tarefas||[])add('tarefa',t.id,t.texto,[t.det,...(t.subtarefas||[]).map(s=>s.texto)].filter(Boolean).join(' '),()=>bgIrTarefa(t.id),(t.dia&&t.dia.length===10?t.dia.slice(8)+'/'+t.dia.slice(5,7):'')+(t.feito?' · feita':''));
  for(const [iso,x] of Object.entries(d?.dias||{})){
    const rot=iso.slice(8)+'/'+iso.slice(5,7)+'/'+iso.slice(0,4);
    for(const e of x.ev||[])add('evento','m'+e.id,e.t,'',()=>bgIrDia(iso),rot);
    if(x.agenda&&String(x.agenda).trim())add('evento','a'+iso,String(x.agenda).split('\n')[0],x.agenda,()=>bgIrDia(iso),rot);
  }
  for(const e of (typeof SM!=='undefined'&&SM.agenda)||[]){const iso=String(e.inicio||'').slice(0,10);if(iso.length===10)add('evento','g'+iso+(e.titulo||''),e.titulo,e.local||'',()=>bgIrDia(iso),iso.slice(8)+'/'+iso.slice(5,7)+'/'+iso.slice(0,4))}
  if(typeof Q!=='undefined'){
    const ponLen=typeof pon!=='undefined'&&pon?Object.keys(pon).length:0;
    if(bgQ.n!==Q.length||bgQ.ref!==Q[0]||bgQ.ult!==Q[Q.length-1]||bgQ.pon!==ponLen){
      bgQ.n=Q.length;bgQ.ref=Q[0];bgQ.ult=Q[Q.length-1];bgQ.pon=ponLen;
      bgQ.docs=Q.map(q=>{
        const alts=q.alts?Object.values(q.alts).join(' '):'';
        const com=typeof q.coment==='string'?q.coment:(q.coment&&typeof q.coment==='object'?Object.values(q.coment).join(' '):'');
        const nota=typeof pon!=='undefined'&&pon?.['n:'+q.id]?String(pon['n:'+q.id]):'';
        const corpo=[q.enunciado,alts,com,q.claudeMd,nota].filter(Boolean).join(' ');
        const arr=v=>Array.isArray(v)?v:typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flat():[];
        const meta=[bgArea(q),...arr(q.cl),...arr(q.tags),...arr(q.pr_tags)].filter(Boolean).join(' ');
        return {tipo:'questao',id:q.id,chave:'questao:'+q.id,titulo:'Questão '+(q.n??'—'),sub:['Questões',bgArea(q),...(q.cl||[]).slice(0,2)].filter(Boolean).join(' › '),corpo,tn:ntNorma('Questão '+(q.n??'')),cn:ntNorma(corpo+' '+meta),abre:()=>bgIrQuestao(q.id)};
      });
    }
    docs.push(...bgQ.docs);
  }
  if(typeof cards!=='undefined'&&Array.isArray(cards)){
    const ult=cards[cards.length-1];
    if(bgFc.n!==cards.length||bgFc.ref!==cards[0]||bgFc.ult!==ult){
      bgFc.n=cards.length;bgFc.ref=cards[0];bgFc.ult=ult;
      bgFc.docs=cards.filter(c=>!c.x).map(c=>{
        const f=typeof fcTxt==='function'?fcTxt(c.f):String(c.f||'');
        const v=typeof fcTxt==='function'?fcTxt(c.v):String(c.v||'');
        const tema=typeof fcMeta==='function'?fcMeta(c).tema:'';
        const titulo=f.slice(0,120)||'(sem frente)';
        const corpo=[f,v].filter(Boolean).join(' — ');
        const sub=['Flashcards',tema,c.tg].filter(Boolean).join(' · ');
        return {tipo:'flashcard',id:c.id,chave:'flashcard:'+c.id,titulo,sub,corpo,tn:ntNorma(titulo),cn:ntNorma(corpo+' '+(c.tg||'')+' '+tema),abre:()=>bgIrFlashcard(c.id)};
      });
    }
    docs.push(...bgFc.docs);
  }
  if(bgBL.docs.length)docs.push(...bgBL.docs);
  if(typeof resumosBusca==='function'){try{for(const r of resumosBusca()||[])add('resumo',r.id,r.titulo,r.texto,r.abre)}catch(e){}}
  return docs;
}
const bgQ={n:-1,ref:null,ult:null,pon:-1,docs:[]};   // índice das questões: montado uma vez por sessão e reaproveitado
const bgFc={n:-1,ref:null,ult:null,docs:[]};

// ----- navegação -----
function bgEspera(fn,t=40){if(typeof NT!=='undefined'&&tela==='notas'&&NT.ed&&NT.el?.isConnected)fn();else if(t>0)setTimeout(()=>bgEspera(fn,t-1),50)}
function bgIrNota(id){
  go('notas');
  bgEspera(()=>{
    const ed=NT.ed;let pos=null;ed.state.doc.forEach((n,off)=>{if(pos==null&&n.attrs.id===id)pos=off});
    if(pos==null){toast('Esse bloco não existe mais.');return}
    const n=ed.state.doc.nodeAt(pos);
    if(n.type.name==='details'){const dom=ed.view.nodeDOM(pos);if(dom instanceof Element){ntPoeAberto(dom,true);ntAbertoSalva(id,true)}}
    try{ed.view.dispatch(ed.state.tr.setSelection(TT.pm.state.Selection.near(ed.state.doc.resolve(pos+1))))}catch(e){}
    const dom=ed.view.nodeDOM(pos);if(dom instanceof Element){dom.scrollIntoView({block:'center'});dom.classList.add('nt-flash');setTimeout(()=>dom.classList.remove('nt-flash'),1500)}
    ed.view.focus();
  });
}
async function bgIrPagina(id,qStr=''){
  if(typeof tela!=='undefined'&&tela!=='notas'&&typeof go==='function')go('notas');
  await ntPainelAbre(id);
  const tokens=bgTokens(qStr||'');if(!tokens.length)return;
  const p=typeof pgAchar==='function'?pgAchar(id):null;
  const tn=ntNorma(p?.titulo||'');
  if(tokens.every(t=>tn.includes(t)))return;
  const abreBusca=(n=40)=>{
    if(typeof NT!=='undefined'&&NT.pagina===id&&NT.ed&&NT.el?.isConnected&&typeof ntBuscaAbre==='function'){
      ntBuscaAbre(NT);
      const inp=NT.buscaEl?.querySelector('input');
      if(inp){inp.value=qStr.trim();ntBuscaSet(NT,qStr.trim(),0);ntBuscaPinta(NT);ntBuscaMostra(NT)}
    }else if(n>0)setTimeout(()=>abreBusca(n-1),50);
  };
  abreBusca();
}
function bgIrBancoLaudos(busca){
  const qStr=String(busca||'');
  if(typeof window!=='undefined')window._blBuscaInicial=qStr;
  if(typeof go==='function')go('notas');
  if(typeof ntLaudosAbre==='function')ntLaudosAbre();
  if(typeof window!=='undefined'&&typeof window._blIrPara==='function')window._blIrPara(qStr);
}
function bgIrFlashcard(id){
  const c=typeof cardBy==='function'?cardBy(id):(typeof cards!=='undefined'?cards.find(x=>x.id===id):null);
  if(!c)return;
  if(typeof fcTags!=='undefined')fcTags.clear();
  if(typeof fcTema!=='undefined')fcTema='';
  if(typeof fcImg!=='undefined')fcImg='todos';
  if(typeof fcSec!=='undefined')fcSec.nav=true;
  if(typeof fcBusca!=='undefined'){
    const txt=typeof fcTxt==='function'?fcTxt(c.f):String(c.f||'');
    fcBusca=txt.slice(0,40);
  }
  go('fc');
  if(typeof fcEditAbre==='function')setTimeout(()=>fcEditAbre(id),60);
}
function bgIrTarefa(id){
  go('tarefas');
  setTimeout(()=>{const r=document.querySelector(`.sm-row[data-tid="${id}"]`);if(r){r.scrollIntoView({block:'center'});r.classList.add('nt-flash');setTimeout(()=>r.classList.remove('nt-flash'),1500)}else if(smTar(id))smEdita(id)},60);
}
function bgIrDia(iso){go('semana');SM.mes=iso.slice(0,7);SM.semana=smDom(iso);smSel(iso)}
function bgIrQuestao(id){
  const q=QID[id];if(!q)return;
  bf={a:'',d:'',s:'',c:'',p:''};bq=q.n!=null?String(q.n):q.enunciado.slice(0,40);bLim=1e9;bAbertos.add(id);go('banco');
  setTimeout(()=>{const el=document.querySelector(`details.bq[data-qid="${id}"]`);if(el){el.scrollIntoView({block:'start'});el.classList.add('nt-flash');setTimeout(()=>el.classList.remove('nt-flash'),1500)}},60);
}

// ----- janela -----
function bgSnippet(d,tokens){
  const t=tokens.find(x=>d.cn.includes(x)),i=t?d.cn.indexOf(t):-1;
  if(i<0||i>=d.corpo.length)return bgEsc(d.sub);
  const a=Math.max(0,i-30);
  return (d.sub?bgEsc(d.sub)+' · ':'')+(a>0?'…':'')+bgEsc(d.corpo.slice(a,i))+'<mark>'+bgEsc(d.corpo.slice(i,i+t.length))+'</mark>'+bgEsc(d.corpo.slice(i+t.length,i+t.length+60));
}
function bgAbre(){
  const aberta=document.querySelector('.bg-m');if(aberta){ntModalFecha(aberta.closest('.nt-modal'));return}
  if(typeof NT!=='undefined'&&NT.sujo&&NT.ed&&typeof ntSalvaDoc==='function')try{ntSalvaDoc(NT)}catch(e){}
  const ov=ntModal('bg-modal',`<input type="text" class="bg-in" placeholder="Buscar em páginas (R3, Atlas, Aulas, Resumos), questões, flashcards, Banco de Laudos, Preliminares..." aria-label="Busca global" autocomplete="off" spellcheck="false"><div class="bg-st mut" aria-live="polite"></div><div class="bg-l" role="listbox"></div>`);
  ov.firstElementChild.classList.add('bg-m');
  const q=ov.querySelector('.bg-in'),l=ov.querySelector('.bg-l'),st=ov.querySelector('.bg-st'),freq=bgFreqLer();let docs=bgDocs(),res=[],sel=0,visto=-1,tm=0;
  const pinta=()=>{
    const t0=performance.now();res=bgBusca(q.value,docs,freq);visto=typeof PRL!=='undefined'?PRL.idxv:-1;if(bgTokens(q.value).length&&typeof prelBuscaLaudos==='function')res=res.concat(bgLaudos(q.value));sel=Math.min(sel,Math.max(0,res.length-1));
    const tokens=bgTokens(q.value);let h='',ult='';
    if(!tokens.length&&res.length)h='<div class="bg-h">Recentes</div>';
    res.forEach((r,i)=>{
      if(tokens.length&&r.d.tipo!==ult){ult=r.d.tipo;h+=`<div class="bg-h">${BG_TIPOS.find(x=>x[0]===ult)[1]}</div>`}
      h+=`<button type="button" role="option" class="bg-it${i===sel?' sel':''}" data-i="${i}"><b>${bgEsc(r.d.titulo||'(sem título)')}</b><small>${bgSnippet(r.d,tokens)}</small></button>`;
    });
    if(!res.length)h=`<p class="bg-v">${tokens.length?'Nada encontrado.':'Digite para buscar. O que você abrir aparece aqui como recente.'}</p>`;
    l.innerHTML=h;l.querySelector('.sel')?.scrollIntoView({block:'nearest'});ov.dataset.ms=String(Math.round(performance.now()-t0));
  };
  const vai=r=>{if(!r)return;ntModalFecha(ov);if(r.d.tipo!=='laudo')bgFreqConta(r.d.chave);r.d.abre(q.value)};
  // laudos e páginas indexando em segundo plano: status discreto e, no máximo a cada 0,6 s, refaz a lista com o que já foi indexado
  bgViva=()=>{
    if(!ov.isConnected){bgViva=null;return}
    const ps=[];
    if(bgPgStatus)ps.push(bgPgStatus);
    if(bgBlStatus)ps.push(bgBlStatus);
    if(typeof PRL!=='undefined'&&PRL.lote?.rodando&&PRL.itens)ps.push(`carregando Preliminares ${PRL.nIdx}/${PRL.itens.length}`);
    st.textContent=ps.join(' · ');
    if(!tm){tm=setTimeout(()=>{tm=0;if(ov.isConnected){docs=bgDocs();pinta()}},300)}
  };
  if(typeof prelLaudosInicia==='function')prelLaudosInicia().catch(()=>{});bgPgHidrata().catch(()=>{});bgBancoLaudosCarrega().catch(()=>{});bgViva();
  q.addEventListener('input',()=>{sel=0;pinta()});
  q.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(res.length){sel=(sel+(e.key==='ArrowDown'?1:-1)+res.length)%res.length;pinta()}}
    else if(e.key==='Enter'){e.preventDefault();vai(res[sel])}
  });
  l.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b)vai(res[+b.dataset.i])});
  pinta();q.focus();if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>{if(q.isConnected)q.focus()});
}
if(typeof window!=='undefined'&&typeof window.addEventListener==='function')window.addEventListener('keydown',e=>{
  if(e.repeat||!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||typeof SM==='undefined')return;
  const k=String(e.key||'').toLowerCase(),ehP=k==='p'||e.code==='KeyP',ehK=k==='k'||e.code==='KeyK';
  if(!ehP&&!ehK)return;
  if(ehK&&e.target?.closest?.('.ProseMirror'))return;   // dentro do texto das Notas, Ctrl+K continua sendo link
  e.preventDefault();e.stopImmediatePropagation();bgAbre();
},true);
// 2.14.0: laudos da extensão Copiar Laudos chegam ao Banco com o Radio aberto em qualquer tela (não só no Banco de Laudos)
if(typeof window!=='undefined'&&typeof document!=='undefined'&&!window.__blFundo){window.__blFundo=1;setTimeout(()=>{import('./laudos/lib/chegadas.js').then(m=>m.iniciarFundo()).catch(()=>{})},5000)}
