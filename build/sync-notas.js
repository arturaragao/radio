/* Radio 1.48 — sincronização de páginas; sem dependência do editor/layout.
 * criarSyncNotas({api, repo, storage?, cache?, alterou?, aparelhoId?, atraso?})
 * listarPaginas(): Promise<metadados[]> — GET condicional do índice, nunca documentos.
 * abrirPagina(id): Promise<página> — GET apenas se o SHA mudou; registra a página aberta.
 * salvarPagina(páginaOuPatch): boolean — enfileira imediatamente; debounce 1500 ms.
 *   Sem doc, hidrata antes de aplicar os campos. {id, excluida:true} retira do índice.
 * versoes(id, {pagina?, ref?, plano?}): commits paginados ou página naquela revisão (plano: histórico antes da 1.48).
 * restaurar(id, ref, plano?): nova gravação da revisão, com data/aparelho atuais.
 * estado(): {paginas, abertas, pendentes, volatil, erro, ultima, enviando} (cópias).
 * Infraestrutura (só semana.js): enviar() drena a fila; integrarPlano(d,sha) migra
 * com CAS e devolve {d,sha}; receberLegado(storage) importa pendências antigas.
 * Cache é opcional, assíncrono, nunca bloqueia a fila ou emite avisos de quota.
 * Confirmação = PUT da página + PUT do índice. Falha deixa a entrada pendente.
 * 1.79.0 (cota do GitHub): salvar = 2 chamadas (PUT página com o sha conhecido + PUT índice a partir do índice em memória, sem GET de conferência;
 *   409 → aí relê e funde). Abrir = cache por sha (0 chamadas) ou 1 GET `raw` (sem base64 nem git/blobs); quem só lê nunca regrava o índice.
 *   Índice leve: `origem` do Notion fica só na página (no índice só tipo/notionId/titulo, usados no vínculo de links da importação).
 *   Página grande (>300 KB) salva após ~10 s ocioso, ao ocultar a aba ou ao abrir outra página; fila grande só no IndexedDB (marcador no localStorage).
 * 1.49.1 (perda real 12/11): nunca descartar texto. Com base desconhecida/≠ remoto, após 409, na migração e na fila
 *   antiga, os blocos são UNIDOS por id (mesmo id → o mais novo; bloco só do remoto fica). Página vazia não apaga remoto
 *   com conteúdo. Migração só limpa o plano após reler cada arquivo e achar todos os ids. PUT que reduziria >50% do texto
 *   sem o usuário ter reduzido nesta sessão guarda antes a versão remota em "notas-recuperadas".
 */
function criarSyncNotas(o){
  const clone=x=>x==null?x:JSON.parse(JSON.stringify(x)),prefixo='bcbr_paginas_pendentes_v2:',
    api=(p,opt)=>o.api(`/repos/${o.repo}/${p}`,opt), b64=s=>btoa(unescape(encodeURIComponent(s))),
    dec=s=>JSON.parse(decodeURIComponent(escape(atob(String(s).replace(/\n/g,''))))),
    chaveId=id=>{if(!/^[\w-]+$/.test(id))throw Error('Identificador de página inválido');return id},
    caminho=id=>'notas/paginas/'+chaveId(id)+'.json',indicePath='notas/indice.json';
  let aparelho=o.aparelhoId;
  try{aparelho||=o.storage?.getItem('bcbr_aparelhoId')}catch(e){}
  aparelho||='a'+Date.now().toString(36)+Math.random().toString(36).slice(2);
  try{o.storage?.setItem('bcbr_aparelhoId',aparelho)}catch(e){}
  let indice=[],etag='',indiceSha=null,indiceConhecido=false,timer=null,voo=null,leitura=null,migrando=null,erro='',ultima=0,seq=0,hidratado=null,filaWrites=Promise.resolve();
  const pend=new Map(),abertas=new Map(),shas=new Map(),revisoes=new Map(),legadoPreservado=[];
  const mudou=()=>{o.alterou?.()};
  const msgErro=e=>o.descreveErro?o.descreveErro(e):(e?.message||'Erro de sincronização');
  const slimOrigem=x=>{if(!x||typeof x!=='object')return undefined;const r={};for(const k of ['tipo','notionId','titulo','mae'])if(x[k]!=null)r[k]=x[k];return Object.keys(r).length?r:undefined};
  const metadados=p=>({id:p.id,titulo:p.titulo||'',pasta:p.pasta||'',ordem:p.ordem||0,atualizado:p.atualizado||'',sha:p.sha,...(p.fixada?{fixada:true}:{}),...(p.oculta?{oculta:true}:{}),...(p.larga?{larga:true}:{}),...(p.copiaDe?{copiaDe:p.copiaDe}:{}),...(slimOrigem(p.origem)?{origem:slimOrigem(p.origem)}:{})});
  const semOrigemPesada=m=>{if(!m||!m.origem)return m;const r=slimOrigem(m.origem),{origem,...resto}=m;return r?{...resto,origem:r}:resto};
  const lista=()=>{const m=new Map(indice.map(p=>[p.id,p]));for(const {p} of pend.values()){if(p.excluida)m.delete(p.id);else m.set(p.id,metadados({...m.get(p.id),...p}))}return [...m.values()]};
  function cache(k,v){try{Promise.resolve(o.cache?.set(k,clone(v))).catch(()=>{})}catch(e){}}
  async function cacheLer(k){try{return await o.cache?.get(k)}catch(e){return null}}
  function gravaFilaIdb(e,localFalhou){
    if(!o.cache?.set)return false;
    const snap=clone({k:e.k,p:e.p,em:e.em,criadoEm:e.criadoEm||e.em,rev:e.rev,baseSha:e.baseSha||null,apagou:!!e.apagou,...(e.removidos?{removidos:e.removidos}:{})});
    try{
      const p1=Promise.resolve(o.cache.set('notas:fila:'+e.k,snap));
      const p2=Promise.resolve(o.cache.set('notas:fila:idx',[...pend.keys()]));
      const ambos=Promise.all([p1,p2]);
      ambos.catch(()=>{});
      filaWrites=filaWrites.then(()=>ambos).catch(()=>{e.idb=false;let ok=!localFalhou&&!e.marcador;
        if(e.marcador){try{o.storage.setItem(e.k,JSON.stringify(e));e.marcador=false;ok=true}catch(x){}}   // IndexedDB falhou: volta a guardar inteira no localStorage
        if(!ok){e.volatil=true;clearTimeout(timer);timer=setTimeout(()=>enviar(),0);mudou()}});
      return true;
    }catch(err){
      return false;
    }
  }
  function removeFilaIdb(k){
    if(!o.cache?.set)return;
    filaWrites=filaWrites.then(async()=>{
      await o.cache.set('notas:fila:'+k,null);
      await o.cache.set('notas:fila:idx',[...pend.keys()]);
    }).catch(()=>{});
  }
  const LIM_LOCAL=1500000,LIM_GRANDE=300000;   // acima de LIM_LOCAL a página inteira vai só ao IndexedDB; acima de LIM_GRANDE o envio espera ociosidade
  function persistir(e){
    let localOk=false,json='';try{json=JSON.stringify(e)}catch(x){}
    e.grande=json.length>LIM_GRANDE;e.marcador=!!(o.cache?.set&&json.length>LIM_LOCAL);
    try{o.storage.setItem(e.k,e.marcador?JSON.stringify({k:e.k,p:{id:e.p.id},em:e.em,criadoEm:e.criadoEm,rev:e.rev,marcador:true}):json);localOk=true}catch(x){localOk=false}
    const idbOk=gravaFilaIdb(e,!localOk);
    if(!localOk&&idbOk){try{o.storage?.removeItem(e.k)}catch(x){}}
    e.idb=idbOk;if(e.marcador&&!idbOk){try{o.storage.setItem(e.k,json);e.marcador=false;localOk=true}catch(x){}}
    e.volatil=!(localOk||idbOk);
    return !e.volatil;
  }
  function carregarFila(){
    try{for(const [k,e] of pend)if(!e.volatil&&!e.idb&&!o.storage?.getItem(k))pend.delete(k);
      for(let i=0;i<(o.storage?.length||0);i++){const k=o.storage.key(i);if(!k?.startsWith(prefixo))continue;
      try{const e=JSON.parse(o.storage.getItem(k));if(e?.p?.id&&e.rev&&!e.marcador){const cur=pend.get(k);if(!cur||(!cur.volatil&&((e.em||0)>(cur.em||0)||((e.em||0)===(cur.em||0)&&String(e.rev)>String(cur.rev))))){chaveId(e.p.id);e.k=k;e.criadoEm=cur?.criadoEm||e.criadoEm||e.em;pend.set(k,e)}}}catch(e){erro='Uma página pendente não pôde ser lida; a cópia local foi preservada.'}
    }}catch(e){}
  }
  function hidratarFila(){
    if(hidratado)return hidratado;
    hidratado=(async()=>{
      if(!o.cache?.get)return false;
      let mudouAlgo=false;
      try{
        const idx=await o.cache.get('notas:fila:idx');
        if(Array.isArray(idx)){
          for(const k of idx){
            if(typeof k!=='string'||!k.startsWith(prefixo))continue;
            const e=await o.cache.get('notas:fila:'+k);
            if(!e?.p?.id||!e.rev)continue;
            try{chaveId(e.p.id)}catch(x){continue}
            const cur=pend.get(k);
            if(!cur||(e.em>(cur.em||0))||(e.em===cur.em&&String(e.rev)>String(cur.rev))){
              e.k=k;e.criadoEm=cur?.criadoEm||e.criadoEm||e.em;e.volatil=false;e.idb=true;
              pend.set(k,e);mudouAlgo=true;
              if(e.p.doc)abertas.set(e.p.id,clone(e.p));
            }
          }
        }
      }catch(e){}
      if(mudouAlgo)mudou();
      return mudouAlgo;
    })();
    return hidratado;
  }
  carregarFila();
  hidratarFila();
  async function ler(path,opt={}){
    try{let f=await api('contents/'+path,opt);if(f.naoMudou)return f;
      if(f.encoding==='none'||(!f.content&&f.size>0)){const b=await api('git/blobs/'+encodeURIComponent(f.sha));f={...f,content:b.content}}
      return {...f,d:dec(f.content)};
    }catch(e){if(e.status===404)return {d:null,sha:null};throw e}
  }
  // 1.79: leitura `raw` (1 chamada, sem base64 nem git/blobs; vale até 100 MB). Não traz sha: quem chama usa o do índice.
  async function lerRaw(path){const r=await api('contents/'+path,{accept:'raw'});return JSON.parse(typeof r?.text==='function'?await r.text():JSON.stringify(r))}
  async function put(path,d,sha){const body={message:'notas: '+path,branch:'main',content:b64(JSON.stringify(d))};if(sha)body.sha=sha;const r=await api('contents/'+path,{method:'PUT',body:JSON.stringify(body)});if(!r?.content?.sha)throw Error('GitHub não confirmou sha');return r.content.sha}
  const conflito=e=>e.status===409||e.status===422;
  async function listarPaginasCache(){
    await hidratarFila();
    if(indice.length)return clone(lista());
    const c=await cacheLer('notas:indice');
    if(Array.isArray(c)&&!indice.length){indice=c;indiceConhecido=true;mudou()}
    return clone(lista());
  }
  async function listarPaginas(){
    await hidratarFila();
    if(leitura)return leitura;
    leitura=(async()=>{try{const f=await ler(indicePath,{etag:etag||undefined});if(!f.naoMudou){if(f.d!==null&&!Array.isArray(f.d))throw Error('Índice de páginas inválido');indice=f.d||[];indiceSha=f.sha;etag=f.etag||'';cache('notas:indice',indice)}indiceConhecido=true;erro='';mudou();try{typeof window!=='undefined'&&window.bgSyncNotifica?.(null,null)}catch(e){}return clone(lista())}
      catch(e){if(!indice.length){const c=await cacheLer('notas:indice');if(Array.isArray(c)){indice=c;indiceConhecido=true}}erro=msgErro(e);mudou();try{typeof window!=='undefined'&&window.bgSyncNotifica?.(null,null)}catch(x){}return clone(lista())}
      finally{leitura=null}})();return leitura;
  }
  function pendente(id){return [...pend.values()].filter(e=>e.p.id===id).sort((a,b)=>a.em-b.em||a.rev.localeCompare(b.rev)).at(-1)}
  async function lerCachePagina(id){
    chaveId(id);
    const c=await cacheLer('notas:pagina:'+id);
    return c?.p?c:null;
  }
  async function baixarPaginaParaIndice(id){
    chaveId(id);await hidratarFila();
    const e=pendente(id);if(e?.p?.doc)return {p:clone(e.p),sha:shas.get(id)||e.p.sha||null};
    const atual=abertas.get(id);if(atual?.doc)return {p:clone(atual),sha:shas.get(id)||atual.sha||null};
    const meta=lista().find(p=>p.id===id);
    const c0=await cacheLer('notas:pagina:'+id);
    if(c0?.p?.doc&&(!meta?.sha||c0.sha===meta.sha)&&!c0.p.excluida)return {p:c0.p,sha:c0.sha};
    if(o.cotaBaixa?.())return null;
    const f=meta?.sha?{d:await lerRaw(caminho(id)),sha:meta.sha}:await ler(caminho(id));
    if(!f?.d||f.d.excluida)return null;
    cache('notas:pagina:'+id,{sha:f.sha,p:f.d});
    return {p:f.d,sha:f.sha};
  }
  async function abrirPaginaCache(id){
    chaveId(id);await hidratarFila();const e=pendente(id);if(e?.p.doc){abertas.set(id,clone(e.p));try{typeof window!=='undefined'&&window.bgSyncNotifica?.(id,e.p)}catch(x){}return clone(e.p)}
    const atual=abertas.get(id);if(atual)return clone(atual);
    const c=await cacheLer('notas:pagina:'+id);if(!c?.p)return null;
    const p=e?{...c.p,...e.p}:c.p;if(p.origem===null)delete p.origem;
    if(c.sha)shas.set(id,c.sha);tamanhos.set(id,textoDe(p.doc));abertas.set(id,clone(p));try{typeof window!=='undefined'&&window.bgSyncNotifica?.(id,p)}catch(x){}return clone(p);
  }
  async function abrirPagina(id){
    chaveId(id);await hidratarFila();descarregarGrandes(id);const e=pendente(id);if(e?.p.doc){abertas.set(id,clone(e.p));try{typeof window!=='undefined'&&window.bgSyncNotifica?.(id,e.p)}catch(x){}return clone(e.p)}
    const meta=lista().find(p=>p.id===id),atual=abertas.get(id),rev=revisoes.get(id)||0;
    if(atual&&meta?.sha&&shas.get(id)===meta.sha&&!e)return clone(atual);
    let p,f=null;
    const c0=meta?.sha?await cacheLer('notas:pagina:'+id):null;   // cache por sha: igual ao do índice = nenhuma chamada
    if(c0?.p&&c0.sha===meta.sha&&!c0.p.excluida){p=c0.p;shas.set(id,c0.sha);tamanhos.set(id,textoDe(p.doc))}
    else{
      try{f=meta?.sha?{d:await lerRaw(caminho(id)),sha:meta.sha}:await ler(caminho(id));if(!f.d||f.d.excluida)throw Object.assign(Error('Página não encontrada'),{status:404});p=f.d;shas.set(id,f.sha);tamanhos.set(id,textoDe(f.d.doc));cache('notas:pagina:'+id,{sha:f.sha,p})}
      catch(x){const c=await cacheLer('notas:pagina:'+id);if(!c?.p)throw x;p=c.p}
      // Só repara índice sem entrada (página órfã); divergência de sha NÃO regrava o índice (quem só lê não gasta PUT nem causa ping-pong entre aparelhos).
      if(f?.d&&!meta){indice=[...indice.filter(x=>x.id!==id),metadados({...f.d,sha:f.sha})];mudou();await atualizarIndice(id,f.d,f.sha,{forcar:true}).catch(()=>{})}
    }
    const novo=pendente(id);if((revisoes.get(id)||0)!==rev&&novo?.p.doc)p=novo.p;else if(e)p={...p,...e.p};
    if(p.origem===null)delete p.origem;
    abertas.set(id,clone(p));try{typeof window!=='undefined'&&window.bgSyncNotifica?.(id,p)}catch(x){}return clone(p);
  }
  // Abrir outra página (ou ocultar a aba) envia já o que estava esperando ociosidade.
  function descarregarGrandes(id){if([...pend.values()].some(x=>x.grande&&x.p.id!==id))enviar().catch(()=>{})}
  function salvarPagina(p){
    chaveId(p.id);const antPend=pendente(p.id),anterior=antPend?.p||abertas.get(p.id)||{},em=Date.now(),
      novo={...clone(anterior),...clone(p),atualizado:p.atualizado||new Date().toISOString(),aparelhoId:aparelho};
    if(novo.origem===null)delete novo.origem;
    const baseSha=antPend?.baseSha||shas.get(p.id)||null;
    const removidos={...(antPend?.removidos||{})};
    if(p.doc&&anterior.doc){
      const idsNovos=new Set(blocosDe(p.doc).map(chaveB));
      for(const b of blocosDe(anterior.doc)){
        const kb=chaveB(b);
        if(!idsNovos.has(kb))removidos[kb]=String(b.atualizado||anterior.atualizado||'');
      }
      for(const id of idsNovos)delete removidos[id];
    }
    const apagouFlag=!!(antPend?.apagou||apagou.has(p.id)||(p.doc&&anterior.doc&&textoDe(p.doc)<textoDe(anterior.doc)));
    const k=prefixo+aparelho+':'+p.id,e={k,p:novo,em,criadoEm:antPend?.criadoEm||em,rev:em.toString(36)+'-'+(++seq)+'-'+Math.random().toString(36).slice(2),baseSha,apagou:apagouFlag,...(Object.keys(removidos).length?{removidos}:{})};
    if(apagouFlag)apagou.add(p.id);
    pend.set(k,e);revisoes.set(p.id,(revisoes.get(p.id)||0)+1);
    if(novo.excluida)abertas.delete(p.id);else if(abertas.has(p.id)||novo.doc)abertas.set(p.id,clone(novo));
    const duravel=persistir(e),ms=duravel?(e.grande?Math.max(o.atraso??1500,o.atrasoGrande??10000):(o.atraso??1500)):0;clearTimeout(timer);timer=setTimeout(()=>enviar(),ms);if(ms>=10000&&typeof timer?.unref==='function')timer.unref();mudou();try{typeof window!=='undefined'&&window.bgSyncNotifica?.(p.id,novo)}catch(x){}return true;
  }
  // Índice sem GET: parte do índice em memória (indice+indiceSha, sempre um par coerente) e só relê após 409.
  // `pag` = página já gravada (ou lida) com o `sha` dela; null/excluida retira a entrada. Ao gravar, remove `origem` pesada (migração automática).
  async function putIndice(l,sha){
    const body={message:'notas: '+indicePath,branch:'main',content:b64(JSON.stringify(l))};if(sha)body.sha=sha;
    const r=await api('contents/'+indicePath,{method:'PUT',body:JSON.stringify(body),etag:''});   // etag:'' só pede o ETag na resposta (sem If-None-Match)
    if(!r?.content?.sha)throw Error('GitHub não confirmou sha');return {sha:r.content.sha,etag:r.etag||''};
  }
  async function atualizarIndice(id,pag,sha,opts={}){
    const entrada=pag&&!pag.excluida?metadados({...pag,sha}):null;let f=null;
    for(let t=0;t<8;t++){
      let base,bsha;
      if(f){base=f.d||[];bsha=f.sha}
      else if(indiceSha){base=indice;bsha=indiceSha}
      else{f=await ler(indicePath);base=f.d||[];bsha=f.sha}
      if(!Array.isArray(base))throw Error('Índice de páginas inválido');
      const existe=base.find(p=>p.id===id);
      if(entrada&&!opts?.excluida&&!opts?.forcar&&existe&&JSON.stringify(canon(existe))===JSON.stringify(canon(entrada)))return {d:pag,sha};
      const l=base.filter(p=>p.id!==id).map(semOrigemPesada);if(entrada)l.push(entrada);
      try{const r=await putIndice(l,bsha);indice=l;indiceSha=r.sha;etag=r.etag;indiceConhecido=true;cache('notas:indice',l);return {d:pag,sha}}
      catch(e){if(!conflito(e))throw e;f=await ler(indicePath)}
    }throw Error('Índice ocupado; a página permanece na fila.');
  }
  async function atualizarIndiceLote(lote){
    if(!lote?.size)return;
    let f=null;
    for(let t=0;t<8;t++){
      let base,bsha;
      if(f){base=f.d||[];bsha=f.sha}
      else if(indiceSha){base=indice;bsha=indiceSha}
      else{f=await ler(indicePath);base=f.d||[];bsha=f.sha}
      if(!Array.isArray(base))throw Error('Índice de páginas inválido');
      const l=base.filter(p=>!lote.has(p.id)).map(semOrigemPesada);
      let mudouAlguma=false;
      for(const [id,{pag,sha}] of lote){
        const entrada=pag&&!pag.excluida?metadados({...pag,sha}):null;
        const existe=base.find(p=>p.id===id);
        if(entrada){
          if(!existe||JSON.stringify(canon(existe))!==JSON.stringify(canon(entrada)))mudouAlguma=true;
          l.push(entrada);
        }else if(existe){
          mudouAlguma=true;
        }
      }
      if(!mudouAlguma)return;
      try{const r=await putIndice(l,bsha);indice=l;indiceSha=r.sha;etag=r.etag;indiceConhecido=true;cache('notas:indice',l);return}
      catch(e){if(!conflito(e))throw e;f=await ler(indicePath)}
    }throw Error('Índice ocupado; a página permanece na fila.');
  }
  // 1.49.1: nunca descartar texto. União por id: bloco só do remoto fica; mesmo id → o de `atualizado` mais novo.
  const textoDe=x=>{let n=0;const v=y=>{if(Array.isArray(y))y.forEach(v);else if(y&&typeof y==='object'){if(typeof y.text==='string')n+=y.text.length;if(y.type==='image')n+=50;Object.values(y).forEach(v)}};v(x);return n};
  const blocosDe=d=>Array.isArray(d?.blocos)?d.blocos:[];
  const docVazio=d=>blocosDe(d).every(b=>b?.conteudo?.type==='paragraph'&&!textoDe(b.conteudo));
  const chaveB=b=>b?.id||JSON.stringify(b?.conteudo);
  // 1.53: um bloco de topo cujo id (e conteúdo idêntico) já existe ANINHADO em outro bloco foi só movido (Tab para dentro de toggle/lista) por um dos lados:
  // a cópia de topo é a versão antiga e sai; nada de texto se perde (o aninhado tem o mesmo conteúdo). Conteúdo diferente (editado dos dois lados) fica nos dois.
  const canon=n=>Array.isArray(n)?n.map(canon):n&&typeof n==='object'?Object.fromEntries(Object.keys(n).sort().map(k=>[k,canon(n[k])]).filter(([k,v])=>v!==null&&v!==undefined&&!(k==='attrs'&&!Object.keys(v).length)&&!(k==='marks'&&!v.length))):n;
  function semMovidosDuplicados(blocos){
    const aninhados=new Map(),colhe=(n,topo)=>{if(!n||typeof n!=='object')return;if(Array.isArray(n)){n.forEach(x=>colhe(x,topo));return}
      if(!topo&&n.attrs?.id)(aninhados.get(n.attrs.id)||aninhados.set(n.attrs.id,[]).get(n.attrs.id)).push(canon(n));(n.content||[]).forEach(x=>colhe(x,false))};
    blocos.forEach(b=>(b?.conteudo?.content||[]).forEach(x=>colhe(x,false)));
    return blocos.filter(b=>{const c=b?.conteudo,id=c?.attrs?.id;if(!id||!aninhados.has(id))return true;const j=JSON.stringify(canon(c));return !aninhados.get(id).some(x=>JSON.stringify(x)===j)});
  }
  function unirBlocos(local,remoto,removidos,conflitos){
    if(docVazio({blocos:local}))return clone(remoto);if(docVazio({blocos:remoto}))return clone(local);
    const R=new Map(remoto.map(b=>[chaveB(b),b])),res=local.map(b=>{
      const r=R.get(chaveB(b));
      if(!r)return clone(b);
      const rVence=String(r.atualizado||'')>String(b.atualizado||'');
      if(Array.isArray(conflitos)&&(b.atualizado||r.atualizado)&&JSON.stringify(canon(b.conteudo))!==JSON.stringify(canon(r.conteudo))){
        const vencedor=rVence?r:b,perdedor=rVence?b:r;
        conflitos.push({bloco:clone(perdedor),lado:rVence?'local':'remoto',vencedorAtualizado:String(vencedor.atualizado||'')});
      }
      return clone(rVence?r:b);
    });
    let ant=null;for(const r of remoto){const k=chaveB(r),i=res.findIndex(b=>chaveB(b)===k);
      if(i>=0){ant=k;continue}
      if(removidos&&Object.prototype.hasOwnProperty.call(removidos,k)&&String(r.atualizado||'')<=String(removidos[k]||''))continue;
      const a=ant===null?-1:res.findIndex(b=>chaveB(b)===ant);res.splice(a+1,0,clone(r));ant=k}
    return semMovidosDuplicados(res);
  }
  const apagou=new Set(),tamanhos=new Map();   // apagou: o usuário reduziu o texto nesta sessão (intencional); tamanhos: texto do último remoto conhecido
  async function guardarConflitos(pagina,conflitos){
    if(!conflitos?.length||!pagina||pagina.id==='notas-recuperadas')return;
    const agora=new Date(),iso=agora.toISOString(),ts=Date.now().toString(36);
    const blocos=[{
      id:'conf-'+ts,
      atualizado:iso,
      conteudo:{type:'paragraph',content:[{type:'text',text:'Conflito automático em “'+(pagina.titulo||pagina.id)+'” ('+agora.toLocaleString('pt-BR')+') — '+conflitos.length+' versão(ões) preservada(s)'}]}
    }];
    conflitos.forEach((c,i)=>{
      const b=clone(c?.bloco||c);
      if(!b||typeof b!=='object')return;
      blocos.push({...b,id:'conf-'+ts+'-'+i,atualizado:b.atualizado||iso});
    });
    await gravar({id:'notas-recuperadas',titulo:'Notas — cópias recuperadas',pasta:'',ordem:0,atualizado:iso,doc:{v:1,blocos},aparelhoId:aparelho},true,{semRecupera:true});
  }
  async function guardarCopia(id,f){   // rede de segurança: versão remota inteira vai para "Notas — cópias recuperadas"
    const tag=String(f.sha||Date.now()).slice(0,8),blocos=blocosDe(f.d.doc).map(b=>({...clone(b),id:'rec-'+tag+'-'+(b.id||Math.random().toString(36).slice(2))}));
    blocos.unshift({id:'rec-'+tag,atualizado:new Date().toISOString(),conteudo:{type:'paragraph',content:[{type:'text',text:'Cópia automática de “'+(f.d.titulo||id)+'” antes de uma gravação que reduziria o texto ('+new Date().toLocaleString('pt-BR')+')'}]}});
    await gravar({id:'notas-recuperadas',titulo:'Notas — cópias recuperadas',pasta:'',ordem:0,atualizado:new Date().toISOString(),doc:{v:1,blocos},aparelhoId:aparelho},true,{semRecupera:true});
  }
  async function gravar(p,uniao=false,meta={}){
    const baseConhecida=shas.get(p.id)||meta.baseSha||null,intencional=apagou.has(p.id)||!!meta.apagou;
    let f=null,sha=baseConhecida,teveConflito=false;if(uniao||!p.doc||!sha){f=await ler(caminho(p.id));sha=f.sha}
    if(f&&!f.d&&p.excluida){if(!meta.adiarIndice)await atualizarIndice(p.id,null).catch(()=>{});return {d:{...p,excluida:true},sha:null}}
    let unir=uniao||(!!f&&baseConhecida!==f.sha);   // base desconhecida/diferente do remoto
    for(let t=0;t<8;t++){
      const conflitos=[];
      let completo={...(f?.d||{}),...p};
      if(f?.d&&uniao&&String(f.d.atualizado||'')>=String(p.atualizado||''))completo={...p,...f.d};   // metadados: o mais novo
      if(!p.doc&&f?.d?.origem&&p.origem&&typeof p.origem==='object')completo.origem={...f.d.origem,...p.origem};   // 1.79: patch de metadados traz origem enxuta do índice; não apaga imagens/importadoEm da página
      delete completo.sha;if(completo.origem===null||(p.doc&&!('origem' in p)&&!(uniao&&completo===f?.d)))delete completo.origem;
      if(p.doc&&f?.d?.doc&&unir)completo.doc={...p.doc,blocos:unirBlocos(blocosDe(p.doc),blocosDe(f.d.doc),meta.removidos,conflitos)};
      if(!completo.doc)throw Error('Conteúdo da página indisponível; alteração preservada.');
      if(f?.d&&!f.d.excluida&&(uniao||docVazio(completo.doc))&&JSON.stringify(completo.doc)===JSON.stringify(f.d.doc)){
        const r=meta.adiarIndice?{d:f.d,sha:f.sha}:await atualizarIndice(p.id,f.d,f.sha);
        if(conflitos.length&&p.id!=='notas-recuperadas'&&!meta.semRecupera){await guardarConflitos(completo,conflitos).catch(()=>{});o.aoResolverConflito?.(p.id,conflitos.length)}
        else if(teveConflito)o.aoResolverConflito?.(p.id);
        return r;
      }   // nada a acrescentar
      if(f?.d&&!f.d.excluida&&docVazio(completo.doc)&&!docVazio(f.d.doc))completo.doc=clone(f.d.doc);   // página vazia nunca apaga remoto com conteúdo
      try{
        if(!f&&!intencional&&p.id!=='notas-recuperadas'&&textoDe(completo.doc)<(tamanhos.get(p.id)||0)*0.5){f=await ler(caminho(p.id));if(f.sha!==sha){unir=true;continue}}
        const antes=f?.d?.doc?textoDe(f.d.doc):0;
        if(antes>0&&textoDe(completo.doc)<antes*0.5&&!intencional&&p.id!=='notas-recuperadas'&&!f.d.excluida)await guardarCopia(p.id,f);
        sha=await put(caminho(p.id),completo,sha);shas.set(p.id,sha);tamanhos.set(p.id,textoDe(completo.doc));
        const resInd=meta.adiarIndice?{d:completo,sha}:await atualizarIndice(p.id,completo,sha);
        if(conflitos.length&&p.id!=='notas-recuperadas'&&!meta.semRecupera){await guardarConflitos(completo,conflitos).catch(()=>{});o.aoResolverConflito?.(p.id,conflitos.length)}
        else if(teveConflito)o.aoResolverConflito?.(p.id);
        return resInd;
      }catch(e){if(!conflito(e))throw e;teveConflito=true;f=await ler(caminho(p.id));sha=f.sha;unir=true}
    }throw Error('Página ocupada; alteração permanece na fila.');
  }
  // Remove legado só depois de reler cada arquivo e achar todos os ids de bloco.
  async function confirmaBlocos(p){const f=await ler(caminho(p.id)),ids=new Set(blocosDe(f.d?.doc).map(chaveB));
    if(!blocosDe(p.doc).every(b=>docVazio({blocos:[b]})||ids.has(chaveB(b))))throw Error('Migração incompleta; plano preservado.')}
  let gerEnvio=0;   // 1.88.0: envio abandonado pelo vigia não mexe mais em `erro`
  async function enviar(){
    clearTimeout(timer);if(voo)return voo;const g=++gerEnvio;
    const executar=async()=>{await hidratarFila();await filaWrites;carregarFila();if(!pend.size)return true;if(o.podeEnviar&&!o.podeEnviar())return false;
      const itens=[...pend.values()].sort((a,b)=>a.em-b.em||a.rev.localeCompare(b.rev));
      const emLote=itens.length>1,loteIndice=new Map(),enviados=[];
      const limpaEnviados=()=>{
        for(const {e,confirmado} of enviados){
          if(pend.get(e.k)?.rev===e.rev){
            pend.delete(e.k);try{if(JSON.parse(o.storage?.getItem(e.k)||'null')?.rev===e.rev)o.storage.removeItem(e.k)}catch(x){}
            removeFilaIdb(e.k);
            if(e.p.excluida)abertas.delete(e.p.id);else if((abertas.has(e.p.id)||e.p.doc)&&confirmado?.d)abertas.set(e.p.id,clone(confirmado.d));
            if(confirmado?.d)cache('notas:pagina:'+e.p.id,{sha:confirmado.sha,p:confirmado.d});
          }
        }
      };
      let ok=true,tentouIndice=false;
      try{
      // Snapshot: edição durante PUT tem outro rev e nunca é retirada por esta confirmação.
      for(const e of itens){
        const confirmado=await gravar(clone(e.p),false,{baseSha:e.baseSha,removidos:e.removidos,apagou:e.apagou,adiarIndice:emLote});ultima=Date.now();if(g===gerEnvio)erro='';
        if(emLote){
          if(confirmado?.d)loteIndice.set(e.p.id,{pag:confirmado.d,sha:confirmado.sha});
          enviados.push({e,confirmado});
        }else if(pend.get(e.k)?.rev===e.rev){
          pend.delete(e.k);try{if(JSON.parse(o.storage?.getItem(e.k)||'null')?.rev===e.rev)o.storage.removeItem(e.k)}catch(x){}
          removeFilaIdb(e.k);
          if(e.p.excluida)abertas.delete(e.p.id);else if((abertas.has(e.p.id)||e.p.doc)&&confirmado?.d)abertas.set(e.p.id,clone(confirmado.d));
          if(confirmado?.d)cache('notas:pagina:'+e.p.id,{sha:confirmado.sha,p:confirmado.d});
        }
      }
      if(emLote&&loteIndice.size){tentouIndice=true;await atualizarIndiceLote(loteIndice);loteIndice.clear()}
      if(emLote)limpaEnviados();
      }catch(e){ok=false;if(g===gerEnvio){erro=msgErro(e);o.aoFalhar?.(e)}}
      finally{if(emLote&&!tentouIndice&&loteIndice.size){try{await atualizarIndiceLote(loteIndice);loteIndice.clear();limpaEnviados()}catch(e){ok=false;if(g===gerEnvio){erro=msgErro(e);o.aoFalhar?.(e)}}}}
      return ok};
    // 1.88.0: vigia — um PUT/lock pendurado nunca mais prende a fila (antes `voo` ficava preso e nada reenviava por horas).
    const exec=o.trava?o.trava(executar):executar();let tmV=null;
    const vigia=new Promise(ok=>{if(typeof setTimeout!=='function')return;tmV=setTimeout(()=>{erro='Envio demorou demais; nova tentativa automática.';try{o.aoFalhar?.(Object.assign(Error(erro),{timeout:true}))}catch(x){}gerEnvio++;ok(false)},o.limiteEnvioMs||360000);if(typeof tmV?.unref==='function')tmV.unref()});
    voo=Promise.race([exec.finally(()=>clearTimeout(tmV)),vigia]).finally(()=>{voo=null;mudou();if(pend.size&&!erro&&(!o.podeEnviar||o.podeEnviar())){clearTimeout(timer);timer=setTimeout(enviar,0)}});return voo;
  }
  // Versões: commits do arquivo da página; {plano:true} lê o histórico anterior à 1.48 (notasDoc / notasPaginas em semana/plano.json).
  async function versoes(id,opt={}){
    const arq=opt.plano?'semana/plano.json':caminho(id);
    if(!opt.ref)return api('commits?path='+encodeURIComponent(arq)+'&per_page='+(opt.porPagina||30)+'&page='+(opt.pagina||1));
    const d=(await ler(arq+'?ref='+encodeURIComponent(opt.ref))).d;if(!opt.plano)return d;
    if(id==='notas')return d?.notasDoc?{id,titulo:'Notas',doc:d.notasDoc,atualizado:d.notasDoc.atualizado||carimbo(d.notasDoc)}:null;
    const p=(d?.notasPaginas?.paginas||[]).find(x=>x?.id===id);return p?.doc?p:null;
  }
  async function restaurar(id,ref,plano=false){const p=await versoes(id,{ref,plano});if(!p?.doc)throw Error('Versão não encontrada');salvarPagina({...p,id,excluida:false,atualizado:new Date().toISOString()});return enviar()}
  const carimbo=doc=>(doc?.blocos||[]).reduce((a,b)=>String(b.atualizado||'')>a?String(b.atualizado):a,'');
  const maiorData=(...ds)=>ds.filter(Boolean).map(String).sort().at(-1)||'';   // sem data: o arquivo remoto, se existir, vence
  const lerLista=k=>{try{const v=JSON.parse(o.storage?.getItem(k)||'null');return Array.isArray(v)?v:null}catch(e){return null}};
  const fnv64=s=>{let h=14695981039346656037n;for(let i=0;i<s.length;i++)h=BigInt.asUintN(64,(h^BigInt(s.charCodeAt(i)))*1099511628211n);return h.toString(16)};
  function paginasLegadas(d){if(!d)return [];const l=(d.notasPaginas?.paginas||[]).filter(p=>p.doc).map(clone);
    if(d.notasDoc)l.push({id:'notas',titulo:'Notas',pasta:'',ordem:0,atualizado:d.notasDoc.atualizado||carimbo(d.notasDoc),doc:clone(d.notasDoc)});
    else if(d.notas?.length&&o.converterAntigas)l.push(o.converterAntigas(d.notas));
    if(d.notas_v138?.length&&o.converterAntigas)l.push({...o.converterAntigas(d.notas_v138),id:'notas-legado-v138',titulo:'Notas — cópia anterior'});
    if(d.notas_conflitos?.length){const blocos=d.notas_conflitos.filter(c=>c.conteudo).map((c,i)=>({id:'recuperado-'+i,atualizado:c.atualizado||c.em||'',conteudo:typeof c.conteudo==='string'?{type:'paragraph',content:[{type:'text',text:c.conteudo}]}:clone(c.conteudo)}));
      l.push({id:'notas-recuperadas',titulo:'Notas — cópias recuperadas',doc:{v:1,blocos},atualizado:carimbo({blocos})})}
    return l;
  }
  async function integrarPlano(d,sha){
    if(migrando){await migrando;const f=await ler('semana/plano.json');return integrarPlano(f.d,f.sha)}
    if(!paginasLegadas(d).length)return {d,sha};
    migrando=(async()=>{for(let t=0;t<8;t++){
      for(const p of paginasLegadas(d)){await gravar({...p,aparelhoId:p.aparelhoId||aparelho},true);await confirmaBlocos(p)}
      const limpo=clone(d);delete limpo.notasDoc;delete limpo.notas;delete limpo.notas_v138;delete limpo.notas_conflitos;
      if(limpo.notasPaginas){delete limpo.notasPaginas.paginas;if(!Object.keys(limpo.notasPaginas).some(k=>k!=='v'))delete limpo.notasPaginas}
      limpo.paginasEmArquivos=2;
      try{const nova=await put('semana/plano.json',limpo,sha);return {d:limpo,sha:nova}}
      catch(e){if(!conflito(e))throw e;const f=await ler('semana/plano.json');d=f.d;sha=f.sha}
    }throw Error('Plano ocupado; migração será retomada.');})().finally(()=>{migrando=null});return migrando;
  }
  // Frases/pastas antigas: sem fusão. Item alterado no aparelho (≠ base) entra por id se for mais novo que o do plano; exclusões não são aplicadas.
  async function aplicarLegadoPlano(x,emIso){
    const alterados=(l,base)=>(Array.isArray(l)?l:[]).filter(i=>i&&typeof i.id==='string'&&JSON.stringify(i)!==JSON.stringify((base||[]).find(b=>b?.id===i.id)));
    const fr=alterados(x.frases,x.baseFrases||x.base||lerLista('bcbr_notasfrases_base_v143')||lerLista('bcbr_notasfrases_base')),
      pt=alterados(x.pastas,x.basePastas||x.base||lerLista('bcbr_notaspastas_base_v143')||lerLista('bcbr_notaspastas_base'));
    if(!fr.length&&!pt.length)return;
    const aplica=(lista,itens)=>{const l=Array.isArray(lista)?clone(lista):[];for(const i of itens){const k=l.findIndex(r=>r?.id===i.id);
      if(k<0)l.push(clone(i));else if(String(i.atualizado||emIso)>String(l[k].atualizado||''))l[k]=clone(i)}return l};
    for(let t=0;t<8;t++){
      const f=await ler('semana/plano.json');if(!f.d)throw Error('Plano indisponível; pendência antiga preservada.');const d=clone(f.d);
      if(fr.length)d.notasFrases=aplica(d.notasFrases,fr);
      if(pt.length)d.notasPaginas={...(d.notasPaginas||{}),pastas:aplica(d.notasPaginas?.pastas,pt)};
      try{await put('semana/plano.json',d,f.sha);return}catch(e){if(!conflito(e))throw e}
    }throw Error('Plano ocupado; pendência antiga será retomada.');
  }
  // Só lê chaves antigas. Sua remoção não é necessária: recibo local impede replay após confirmação.
  async function receberLegado(){
    if(!o.storage)return;
    const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,'0')).join('');
    const ok143=new Set(lerLista('bcbr_notasdoc_pendente_v143_legado_ok')||[]),ops=[];
    legadoPreservado.length=0;
    for(let i=0;i<o.storage.length;i++){
      const k=o.storage.key(i);if(k!=='bcbr_notasdoc_pendente'&&!k?.startsWith('bcbr_notasdoc_pendente:'))continue;
      const raw=o.storage.getItem(k);if(raw===null)continue;
      const h=await hash(raw);if(o.storage.getItem('bcbr_migrada_v2:'+k)===h)continue;
      try{
        const x=JSON.parse(raw);
        if(!x||typeof x!=='object'||!['blocos','paginas','frases','pastas','conflitos'].some(c=>Array.isArray(x[c])))throw Error('formato');
        ops.push({k,raw,x,h});
      }catch(e){legadoPreservado.push(k);erro='Pendência antiga ilegível; preservada no aparelho.'}
    }
    try{
      for(const {k,raw,x,h} of ops.sort((a,b)=>(Number(a.x.em)||0)-(Number(b.x.em)||0)||a.k.localeCompare(b.k))){
        if((k==='bcbr_notasdoc_pendente'&&(ok143.has(fnv64(raw))||ops.some(y=>y.k==='bcbr_notasdoc_pendente:legado:'+fnv64(raw))))||(typeof x.legadoRaw==='string'&&ok143.has(fnv64(x.legadoRaw)))){
          try{o.storage.setItem('bcbr_migrada_v2:'+k,h)}catch(e){}continue;
        }
        const emIso=Number.isFinite(x.em)&&x.em>0?new Date(x.em).toISOString():'';
        const basePag=Array.isArray(x.basePaginas)?x.basePaginas:(!Array.isArray(x.blocos)&&Array.isArray(x.base)?x.base:lerLista('bcbr_notaspag_base_v143')||lerLista('bcbr_notaspag_base')||[]);
        const pags=[];
        if(Array.isArray(x.paginas)){
          for(const p of x.paginas)if(p?.id&&p.doc){const b=basePag.find(y=>y?.id===p.id);if(!b||JSON.stringify(p)!==JSON.stringify(b))pags.push({...p,atualizado:maiorData(p.atualizado,emIso,carimbo(p.doc))})}
        }
        if(Array.isArray(x.blocos))pags.push({id:'notas',titulo:'Notas',pasta:'',ordem:0,doc:{v:1,blocos:x.blocos},atualizado:maiorData(emIso,carimbo({blocos:x.blocos}))});
        if(Array.isArray(x.conflitos)&&x.conflitos.length){
          const blocos=x.conflitos.filter(c=>c?.conteudo).map((c,i)=>({id:'recuperado-'+i,atualizado:c.atualizado||c.em||emIso,conteudo:typeof c.conteudo==='string'?{type:'paragraph',content:[{type:'text',text:c.conteudo}]}:clone(c.conteudo)}));
          if(blocos.length)pags.push({id:'notas-recuperadas-'+fnv64(k),titulo:'Notas — cópias recuperadas',doc:{v:1,blocos},atualizado:maiorData(emIso,carimbo({blocos}))});
        }
        for(const p of pags)await gravar({...p,aparelhoId:aparelho},true);
        await aplicarLegadoPlano(x,emIso);
        try{o.storage.setItem('bcbr_migrada_v2:'+k,h)}catch(e){}
      }
    }catch(e){erro=msgErro(e)}
  }
  async function baixarTodas(aoAndar){
    const pgs=await listarPaginas(),imgs=new Set(),colhe=x=>{const s=JSON.stringify(x||'');for(const m of s.matchAll(/\.\/img\/([^"'\s?#<>\\]+)/g)){let nm=m[1];try{nm=decodeURIComponent(nm)}catch(e){}imgs.add(nm)}};
    let n=0;
    for(const m of pgs){
      if(o.cotaBaixa?.())break;   // 1.79: cota do GitHub quase no fim: para e retoma na próxima rodada
      try{
        let p=abertas.get(m.id);
        if(!p||!m.sha||shas.get(m.id)!==m.sha){
          const c=await cacheLer('notas:pagina:'+m.id);
          if(c?.p&&m.sha&&c.sha===m.sha){p=c.p;if(!abertas.has(m.id)){shas.set(m.id,c.sha);abertas.set(m.id,clone(p))}}
          else p=await abrirPagina(m.id);
        }
        if(p?.doc)colhe(p.doc);
      }catch(e){if(e?.limite||e?.status===403||e?.status===429)break}
      n++;aoAndar&&aoAndar(n,pgs.length);
    }
    return {paginas:pgs.length,imagens:[...imgs]};
  }
  const criadoEmMin=()=>[...pend.values()].reduce((m,e)=>Math.min(m,e.criadoEm||e.em||Date.now()),Infinity);
  const pendentesDetalhe=(comPayload=false)=>[...pend.values()].sort((a,b)=>(a.criadoEm||a.em)-(b.criadoEm||b.em)).map(e=>({
    id:'nota:'+e.p.id,pageId:e.p.id,tipo:'nota',
    titulo:(e.p.excluida?'Excluir nota: ':'Nota: ')+(e.p.titulo||e.p.id),
    detalhe:e.p.excluida?'Exclusão pendente':'Alteração pendente',
    criadoEm:e.criadoEm||e.em,atualizadoEm:e.em,rev:e.rev,erro:erro||'',
    ...(comPayload?{payload:clone(e.p)}:{})
  }));
  return {listarPaginas,listarPaginasCache,abrirPagina,abrirPaginaCache,lerCachePagina,baixarPaginaParaIndice,cacheLer:k=>cacheLer(k),cacheGravar:(k,v)=>cache(k,v),baixarTodas,salvarPagina,versoes,restaurar,enviar,integrarPlano,receberLegado,pendentesDetalhe,pronto:hidratarFila(),
    resumo:()=>({pendentes:pend.size,volatil:[...pend.values()].some(e=>e.volatil),erro,ultima,enviando:!!voo,indiceConhecido,criadoEmMin:pend.size?criadoEmMin():0}),
    descarregar:()=>enviar(),
    paginasMeta:()=>clone(lista()),
    estado:()=>({paginas:clone(lista()).map(m=>{const og=abertas.get(m.id)?.origem;return og?{...m,origem:clone(og)}:m}),abertas:clone(Object.fromEntries(abertas)),pendentes:pend.size,volatil:[...pend.values()].some(e=>e.volatil),erro,ultima,enviando:!!voo,indiceConhecido,legado:clone(legadoPreservado)})};
}
if(typeof module!=='undefined'&&module.exports)module.exports={criarSyncNotas};

// Adaptador do app. IndexedDB usa o store já compartilhado pelo shim; falhar é normal.
const SyncNotas=typeof BCBR==='undefined'?null:criarSyncNotas({
  api:(p,o)=>BCBR.api(p,o),repo:BCBR.REPO,
  atraso:8000,   // 2.18.4 (31/12/2026): junta as gravações de quem está digitando (antes 1,5 s = 2 commits por pausa; 34 mil commits). A fila já fica gravada no aparelho antes do envio e sai na hora ao ocultar/fechar a aba.
  trava:fn=>{
    if(typeof navigator==='undefined'||!navigator.locks?.request)return fn();
    if(typeof AbortController!=='function'||typeof setTimeout!=='function')return navigator.locks.request('radio-paginas-v2',fn);
    const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),8000);
    if(typeof tm?.unref==='function')tm.unref();
    return navigator.locks.request('radio-paginas-v2',{signal:ac.signal},()=>{clearTimeout(tm);return fn()}).catch(e=>{clearTimeout(tm);if(e?.name==='AbortError')return false;throw e});
  },
  storage:(()=>{try{return localStorage}catch(e){return null}})(),
  cache:(()=>{
    const IDB_MS=2500;
    let db;
    const abrir=()=>{
      if(typeof window!=='undefined'&&window.BCBR?.idbIndisponivel)return Promise.reject(Error('cache indisponível'));
      if(db)return db;
      db=new Promise((ok,no)=>{
        let fim=false;
        const done=(fn,v,indisp)=>{
          if(fim)return;fim=true;
          if(tm&&typeof clearTimeout==='function')clearTimeout(tm);
          if(indisp&&typeof window!=='undefined'&&window.BCBR)window.BCBR.idbIndisponivel=true;
          fn(v);
        };
        const tm=typeof setTimeout==='function'?setTimeout(()=>done(no,Error('cache timeout'),true),IDB_MS):null;
        if(typeof tm?.unref==='function')tm.unref();
        try{
          const r=indexedDB.open('bcbr',1);
          r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('kv'))r.result.createObjectStore('kv')};
          r.onsuccess=()=>{
            const d=r.result;
            if(d)d.onversionchange=()=>{try{d.close?.()}catch(e){}db=null};
            if(fim){try{d?.close?.()}catch(e){}return}
            done(ok,d,false);
          };
          r.onerror=()=>done(no,r.error||Error('cache erro'),true);
          r.onblocked=()=>done(no,Error('cache indisponível'),true);
        }catch(e){done(no,e,true)}
      });
      db.catch(()=>{});
      return db;
    };
    const op=async(k,v,grava)=>{
      const d=await abrir();
      return new Promise((ok,no)=>{
        let fim=false;
        const done=(fn,val)=>{if(fim)return;fim=true;if(tm&&typeof clearTimeout==='function')clearTimeout(tm);fn(val)};
        const tm=typeof setTimeout==='function'?setTimeout(()=>done(no,Error('cache op timeout')),IDB_MS):null;
        if(typeof tm?.unref==='function')tm.unref();
        try{
          const t=d.transaction('kv',grava?'readwrite':'readonly'),r=grava?t.objectStore('kv').put(v,k):t.objectStore('kv').get(k);
          t.oncomplete=()=>done(ok,r.result);t.onerror=t.onabort=()=>done(no,t.error||Error('cache op erro'));
        }catch(e){done(no,e)}
      });
    };
    return {get:k=>op(k,null,false),set:(k,v)=>op(k,v,true)};
  })(),
  converterAntigas:notas=>{const blocos=ntOrdenadas(notas).map(ntNotaParaBloco);return {id:'notas',titulo:'Notas',doc:{v:1,blocos},atualizado:blocos.reduce((s,b)=>b.atualizado>s?b.atualizado:s,'')}},
  aoResolverConflito:id=>{try{window.RadioFila?.marcaConflitoResolvido?.('Nota: '+id)}catch(e){}},
  aoFalhar:e=>{try{window.RadioFila?.aoFalhar?.(e)}catch(x){}},
  descreveErro:e=>typeof window!=='undefined'&&window.RadioFila?.descreveErro?window.RadioFila.descreveErro(e):(e?.message||'Erro de sincronização'),
  podeEnviar:()=>{const b=typeof window!=='undefined'&&window.BCBR;if(!b)return true;if((b.pausaAte||0)>Date.now())return false;let tk='';try{tk=localStorage.getItem('bcbr_gh_token')||''}catch(e){}return !(b.chaveErro&&(!b.chaveErroToken||b.chaveErroToken===tk))},
  cotaBaixa:()=>{const c=typeof window!=='undefined'&&window.BCBR?.cota;return !!c&&c.rest<1500},
  alterou:()=>{if(typeof RadioFila!=='undefined')RadioFila.atualizaUI();else if(typeof rdPinta==='function')rdPinta();if(typeof ntLateralPinta==='function')ntLateralPinta()}
});
if(typeof window!=='undefined'){
  const descarrega=()=>{try{SyncNotas?.enviar()}catch(e){}};
  window.addEventListener('pagehide',descarrega);
  if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')descarrega()});
  window.addEventListener('online',()=>{if(typeof RadioFila==='undefined')SyncNotas?.enviar().then(()=>smPuxar())});
  window.addEventListener('storage',e=>{if(e.key?.startsWith('bcbr_paginas_pendentes_v2:')){if(typeof RadioFila!=='undefined')RadioFila.tentarAgora('storage');else SyncNotas?.enviar().then(()=>smPuxar())}});
}
