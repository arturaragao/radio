"""Monta o app a partir do código do artefato Banco CBR (fonte/), aplicando as trocas do app.
Uso: python build/montar.py  -> gera index.html e app.js na raiz. Não editar index.html/app.js à mão: editar aqui ou em fonte/."""
import os, re
R = os.path.join(os.path.dirname(__file__), "..")
VERSAO = "2.18.4"
# 2.18.3: imagens das Notas guardam a qualidade original (sem reduzir a 1600 px nem regravar em JPEG 82); só acima de 8 MB vira JPEG 95 até 4096 px
# 2.18.2: medidor de abertura (medidor.js): mede no aparelho o tempo até ficar pronto e o que baixou; ver com ?medir
# 2.17.0: Notas — barras flutuantes inferiores (selecao de blocos, fotos copiadas, Desfazer) numa pilha unica que nunca se sobrepoe; aviso global sobe acima dela
# 2.15.4: corrige contraste do botão Desfazer no aviso, seleção múltipla no toque/sobreposição pai-filho, expansão lazy mantendo seleção e recorte seguro, espaço do teclado no iPhone, limpeza da fila após falha parcial no lote, busca lazy com hardBreak/átomos, preserva credencial offline ao desligar, anti-zoom em campos restantes e poda lazy ao atualizar toggle fechado
# 2.15.3: corrige ReferenceError em apagaLazyNo ao remover bloco remoto em página grande (achado durante porte para o Pato)
# 2.15.2: PWA iOS (mobile-web-app-capable, status-bar-style) e anti-zoom em campos restantes no celular
# 2.15.1: Notas — remove Recentes da lateral, corrige centralização do X no celular e ícones SVG em botões, botão limpar filtro, Voltar com rótulo em Atlas/Laudos/Preliminares e Sumário refinado (>=3 itens, chevron, abre toggle)
# 2.15.0: Notas — proteção contra perda de texto (toggle lazy, imagens offline, conflito de bloco, Desfazer/Recortar), celular (>=44px, filtro/Recentes, Voltar Atlas/Laudos/Prel, barra completa, touchmove passivo, teclado/viewport, pré-carga só no Wi-Fi), performance (carrossel/alvo/plugins incrementais, Ctrl+F seletivo, sync lazy, índice em lote), Kit UI v3 (Sépia/Âmbar, ícones Lucide SVG, View Transitions, popover nativo, Sumário no PC, contraste WCAG >=4,5)
# 2.14.0: Banco de Laudos — extrato "Chegadas e erros" (Mais opções) e laudos da extensão chegando com o Radio aberto em qualquer tela
# 2.6.0: Notas Laudos — várias frases dos achados na mesma conclusão, leitura da IA por laudo inteiro, grupo de achados incidentais, laudo lateral com imagens e fechando ao clicar fora
# 2.5.0: Notas Laudos — glossário das alterações do Banco de Laudos (Crânio; Cabeça e Pescoço), sem IA no uso; lote opcional para a IA
# 1.65.0: sincronização durável em IndexedDB (Notas, Progresso, Semana), reenvio automático 30s/online/aba/abertura com backoff 403/429, merge 409 no progresso, aviso claro / faixa fixa >10 min ou erro de chave / detalhes / exportar pendências / beforeunload, e migração de flashcards fundidos (v:2 + resumos/fundidos.json)
# 1.64.0: Preliminares fechados por padrão (lembra abertos); botão offline clean com check verde nítido e anel/barra %; aviso sem texto; flashcards HTML sanitizado/formatado + painel <= 90 px + imagens (caminhos/acentos/cache); 403/429 com espera e mensagem sem "sem conexão"
# 1.63.0: Flashcards — atalhos (Espaço vira/volta, Enter próximo, G abre/fecha imagem), filtros/grupos por tema e com/sem imagem, flashcards/questoes.json, bloco diário de 100 ("Hoje: 100 cards"); Notas: cursor no fim do texto colado
# 1.62.0: Notas rápidas (debounce 800 ms, abertura do cache IndexedDB, render progressivo, lazy images); botão "Baixar offline" ao lado de sincronizado; Preliminares com dias abertos por padrão (lembra fechados)
# 1.61.0: Flashcards — bloco persistente (sincronizado), painel superior igual ao de Questões, setas ←/→ e retomada nos resumos
# 1.60.0: aba Questões abre no tema escuro e demais abas no tema claro por padrão (escolha manual em Config segue valendo)
# 1.59.0: Notas — imagem sem barra flutuante; clique direito preserva a seleção e oferece copiar/recortar blocos
# 1.58.0: Notas — página raiz em botão de texto fixo ao lado da abertura da lateral, também no celular
# 1.57.0: Notas — retângulo seleciona células em qualquer nível; Tab recua o bloco (indent) como filho do anterior; robô trata o recuo como achado/conclusão
# 1.56.0: Notas — arrasto estilo Notion nos filhos do toggle; copiar blocos com imagens; clique na imagem só seleciona, duplo clique amplia
# 1.55.0: laudos guardados no aparelho (opt-in); copiar acesso; copiar laudo; Notas: barra lateral só com texto
# 1.54.0: Ctrl+P acha texto dentro dos laudos dos Preliminares (índice só em memória); Preliminares: lista Por dia / Por exame
# 1.53.0: abre em Notas; Preliminares: conferido (plano), por dia, período rápido, rodapé do PACS fora, copiar preliminar/corrigido, rolagem estável
# 1.52.0: fileira do dia em uma linha; Foco sem Meta; resumos ligados ao Foco, aos flashcards e às Notas (resumos/indice.json)
# 1.51.0: tabelas nas Notas (Tiptap extension-table; "/Tabela", minibarra de linhas e colunas, importação do Notion como tabela)
# 1.50.5: Preliminares sem ícone de página e sem legenda; "sem correção" → "sem mudanças"
# 1.50.4: Preliminares passa para dentro de Notas (barra lateral, pasta Laudos, abaixo de Notas USG); aba do topo removida
# 1.50.3: Preliminares — Corrigido já abre; preliminar e definitivo recolhidos; laudo em folha branca Arial, sem espaçamento
# 1.50.2: Preliminares mostra "aguardando definitivo" (par sem definitivo do chefe; o robô completa depois)
js = open(f"{R}/fonte/artefato-app.js", encoding="utf8").read()
js = js.split("<script>", 1)[1].rsplit("</script>", 1)[0]
head = open(f"{R}/fonte/artefato-head.html", encoding="utf8").read()

# 1.45.0: estado de salvamento na mesma linha do titulo, ao lado da sincronizacao.
rd_inline = '<button type="button" id="rd_sync" onclick="rdSyncAbre()" aria-live="polite">Aguardando</button>'
head = head.replace('<div class="hr">', '<div class="hr">' + rd_inline, 1)
head = head.replace('<div class="rd-topo">' + rd_inline + '<button', '<div class="rd-topo"><button', 1)
assert head.count('id="rd_sync"') == 1
head = head.replace('<span id="sync" class="local">', '<span id="sync" class="local" onclick="rdSyncAbre()" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();rdSyncAbre()}" role="button" tabindex="0">', 1)
head = head.replace('<nav id="nav"></nav>', '<nav id="nav"></nav><div id="rd_faixa" class="rd-faixa" role="alert" hidden></div>', 1)
# 1.62.0: botão "Baixar offline" ao lado do indicador "sincronizado"
of_btn = '<button type="button" id="of_btn" class="tg of-btn" onclick="ofAlterna()" title="Baixar offline \u00b7 calculando\u2026" aria-label="Baixar offline" aria-pressed="false" data-estado="off"></button>'
head = head.replace('<button class="tg" id="tg"', of_btn + '<button class="tg" id="tg"', 1)
assert head.count('id="of_btn"') == 1

def troca(a, b, n=1):
    global js
    c = js.count(a)
    assert c == n, f"esperava {n}x, achei {c}x: {a[:80]}"
    js = js.replace(a, b)

# imagens do repositório privado (servidas pelo sw.js)
troca("const $=s=>document.querySelector(s);", "window.BCBR_APP_ATIVO=true;\nconst $=s=>document.querySelector(s);")
troca("const imgSrc=u=>String(u).startsWith('u:')?",
      "const imgSrc=u=>String(u).startsWith('gh:')?(window.BCBR&&BCBR.imgPronta(String(u).slice(3))||'./img/'+String(u).slice(3).split('/').map(encodeURIComponent).join('/')):String(u).startsWith('u:')?")
# 1.19.1: botão de tema só com ícone (Artur: com a versão do APK no topo ele descia para outra linha)
troca("b.textContent=t==='auto'?'Tema: auto':t==='claro'?'Tema: claro':'Tema: escuro'",
      "{b.textContent=t==='auto'?'◐':t==='claro'?'☀':'☾';b.title=b.ariaLabel='Tema: '+t}")
# número da questão = número no Notion
troca("const posDe=q=>+q.id.slice(1);", "const posDe=q=>q.n??1e5;")
troca("Notion #${posDe(q)%1000}${q.n!=null?' · Q'+q.n+'/'+q.grupo:''}", "Notion #${q.n??'—'}")
# comentário do curso + do Claude em cada alternativa
troca("${fb&&q.coment[l]?`<div class=\"mut md cm\" style=\"margin-top:6px\">${md(q.coment[l])}</div>`:''}", "${fb?comentAlt(q,l):''}")
# ponto de ensino do curso antes do CCQ do Claude
troca("${pontoBloco(q)}${iaBloco(q)}", "${cursoBloco(q)}${claudeMdBloco(q)}${pontoBloco(q)}${iaBloco(q)}")
# IA = Gemini
troca("'CCQ e resumo rápido com o Claude ('+keyLab('ia')+')'", "'CCQ e resumo rápido com IA ('+keyLab('ia')+')'")
troca("toast('O Claude não está disponível nesta janela.')", "toast('Cole a chave do Gemini em Banco › Chaves deste aparelho.')")
troca("toast(e&&e.code==='not_granted'?'Permissão negada para usar o Claude.':'Não consegui gerar agora. Tente de novo.')",
      "toast(e&&e.code==='not_granted'?'Cole a chave do Gemini em Banco › Chaves deste aparelho.':'Não consegui gerar agora. Tente de novo.')")
# botão de IA: modelo novo de comentário (+ "Por que você errou")
i0 = js.index("const prompt=`Tutor de radiologia"); i1 = js.index("`;", i0) + 2
js = js[:i0] + "const prompt=promptIA(q);" + js[i1:]
# imagens: minivisualizador
troca("const imgs=(q.imgs||[]).filter(imgSrc).map(u=>`<img src=\"${imgSrc(u)}\" onclick=\"zoom('${u}')\" loading=\"lazy\" alt=\"Imagem da questão\">`).join('');", "const imgs=galeria(q,'q',fb);")
troca("const imgsC=fb?(q.imgsCom||[]).filter(imgSrc).map(u=>`<img src=\"${imgSrc(u)}\" onclick=\"zoom('${u}')\" alt=\"Imagem do comentário\">`).join(''):'';", "const imgsC=fb?galeria(q,'c'):'';")
# peso das áreas automático
troca("function pesoArea(id,S){if(cfg.pesos[id]!=null)return cfg.pesos[id];const tot=Q.length||1;return (S[id]?.banco||0)/tot*100}",
      "function pesoArea(id,S){if(cfg.pesoAuto===false&&cfg.pesos[id]!=null)return cfg.pesos[id];return incidencia(id)}")
i0 = js.index("<h3>Peso das áreas na prova (%)</h3>"); i1 = js.index("</label>`).join('')}</div></div>`;", i0) + len("</label>`).join('')}</div>")
js = js[:i0] + "${pesosUI()}" + js[i1:]
# layouts + setas ↑/↓ rolam a página depois de responder
troca("function render(){", "function render(){aplicaLayout();")
troca("  if(tela==='fcstudy'){fcKey(e);return}", "  if(tela==='fc'&&!e.shiftKey&&(k==='ArrowDown'||k==='ArrowUp')){e.preventDefault();qRola(k==='ArrowDown'?1:-1);return}\n  if(tela==='fcstudy'){fcKey(e);return}")
troca("  if(!fb&&(k==='ArrowDown'||k==='ArrowUp')){e.preventDefault();", "  if(fb&&(k==='ArrowDown'||k==='ArrowUp')){e.preventDefault();qRola(k==='ArrowDown'?1:-1);return}   // depois de responder: rolagem suave da página (build/questoes.js)\n  if(!fb&&(k==='ArrowDown'||k==='ArrowUp')){e.preventDefault();")
troca("return `<div class=\"alt ${c} ${cut.includes(l)?'cutd':''}\"", "return `<div class=\"alt ${c} ${cut.includes(l)?'cutd':''} ${tx.length<60?'curta':''} ${tx.length<28?'curtinha':''}\"")
# Quiz e Banco compartilham o corpo da questão; Banco usa alternativas somente para leitura.
i0 = js.index("  const alts=Object.entries(q.alts).map", js.index("function vQuiz(){"))
i1 = js.index("  const imgs=", i0)
js = js[:i0] + "  const alts=qAlternativas(q,{r,fb,sel,cut});\n" + js[i1:]
troca('<div class="enun" style="margin-top:10px">${esc(q.enunciado)}</div><div class="imgs">${imgs}</div>${alts}',
      '${qEnunciado(q,imgs)}${alts}')
troca("${fb?difTag(q)+prAcertoBloco(q):''}", "${fb?qDificuldade(q):''}")
js = js.replace("${pesosUI()}", "${layoutUI()}${pesosUI()}", 1)
# modo pré-prova: as funções originais viram *Orig e as novas (build/banco.js) decidem
troca("function revisaoDoDia(n=cfg.diario,exclui=new Set()){", "function revisaoDoDiaOrig(n=cfg.diario,exclui=new Set()){")
troca("function questoesTema(t){", "function questoesTemaOrig(t){")
troca("function simulado(et){", "function simuladoOrig(et){")
troca("function novasArea(id){", "function novasAreaOrig(id){")
troca("function comecaFiltro(){", "function comecaFiltroOrig(){")
# cartão da RI: texto e contador seguem a lista de verdade (22/10/2026)
troca("`<p class=\"mut\">${cfg.diario} questões do dia (a lista só muda à 00:00): ${devidas} vencidas no total, o restante sorteado com mais peso nos temas frequentes e fracos.</p>", "`<p class=\"mut\">${riDesc(devidas)}</p>")
js = js.replace("${layoutUI()}${pesosUI()}", "${modoProvaUI()}${layoutUI()}${pesosUI()}", 1)
# sugestões 1–5
troca("all.push(l);log.push(l);aplicaSrs(l);syncEst();persist(wkKey(l.t));", "all.push(l);log.push(l);aplicaSrs(l);syncEst();persist(wkKey(l.t));posResposta(q,l);")
troca("${cursoBloco(q)}${claudeMdBloco(q)}${pontoBloco(q)}${iaBloco(q)}", "${bannerResp(q,r)}${blocoFeedback(q,r,`${cursoBloco(q)}${claudeMdBloco(q)}${pontoBloco(q)}${iaBloco(q)}`)}")
troca("  ${chipsHoje(agendados)}", "  ${metaProvaCard()}${chipsHoje(agendados)}")
troca("const inc=x.qs.length/tot*100,", "const inc=(modoProva()?x.qs.reduce((a,q)=>a+({f:1,m:.6,d:.05}[q._d]??.6),0):x.qs.length)/tot*100,")
# texto da sincronização
troca("<h3>Backup manual</h3>", "${rdCfgSyncHtml()}${rdBackupHtml()}<h3>Backup manual</h3>")
troca("['sync','Sincronização e backup']", "['sync','Sincronização']")
js = js.replace("Seu progresso é salvo automaticamente na sua conta e aparece igual em todos os aparelhos que abrirem este link.",
                "Seu progresso é salvo automaticamente no GitHub (banco-cbr-app) e aparece igual em todos os aparelhos.")

# aba Banco nova: igual ao Notion (todas, numeradas, em toggle)
ini = js.index("let bq='';\nfunction vBanco(){")
fim = js.index("let cfgTab='geral';")
js = js[:ini] + open(f"{R}/build/banco.js", encoding="utf8").read() + "\n\n" + js[fim:]

# 1.63.0: Flashcards — questoes.json + fcHoje no cfg + atalhos + aba/bloco 100/dia (build/flashcards.js)
troca("  cards=cards.filter(c=>!c._rs||vistos.has(c.id))}\nrsSemeia();",
      "  const fqL=Array.isArray(window.FC_QUESTOES)?window.FC_QUESTOES:(window.FC_QUESTOES&&Array.isArray(window.FC_QUESTOES.cards)?window.FC_QUESTOES.cards:[]);\n  fqL.forEach(k=>{if(!k||!k.id)return;vistos.add(k.id);const tg='Questões do banco;',ex=idx.get(k.id),fi=Array.isArray(k.fi)&&k.fi.length?k.fi:null,vi=Array.isArray(k.vi)&&k.vi.length?k.vi:null;if(!ex){const c={id:k.id,f:k.f,v:k.v,tg,u:0,_rs:1};if(fi)c.fi=fi;if(vi)c.vi=vi;cards.push(c);idx.set(c.id,c)}else if(ex._rs){Object.assign(ex,{f:k.f,v:k.v,tg});if(fi)ex.fi=fi;else delete ex.fi;if(vi)ex.vi=vi;else delete ex.vi}else{if(!ex.fi?.length&&fi)ex.fi=fi;if(!ex.vi?.length&&vi)ex.vi=vi}});\n  if(typeof fcMetaLimpa==='function')fcMetaLimpa();\n  cards=cards.filter(c=>!c._rs||vistos.has(c.id))}\nrsSemeia();")
troca("c.fcMortos=c.fcMortos&&typeof c.fcMortos==='object'&&!Array.isArray(c.fcMortos)?c.fcMortos:{};",
      "c.fcMortos=c.fcMortos&&typeof c.fcMortos==='object'&&!Array.isArray(c.fcMortos)?c.fcMortos:{};c.fcHoje=c.fcHoje&&typeof c.fcHoje==='object'&&typeof c.fcHoje.d==='string'&&Array.isArray(c.fcHoje.feitos)?c.fcHoje:null;")
troca("const nova=normCfg(x.cfg),ri=riPreserva(cfg.ri,nova.ri),mor=fcOk?fcMortosUne(cfg.fcMortos,nova.fcMortos):nova.fcMortos,fcb=fcOk?fcBlocosPreserva(cfg.fcBlocos,nova.fcBlocos,mor):nova.fcBlocos,republica=JSON.stringify(ri)!==JSON.stringify(nova.ri)||JSON.stringify(fcb)!==JSON.stringify(nova.fcBlocos)||JSON.stringify(mor)!==JSON.stringify(nova.fcMortos);\n      nova.ri=ri;nova.fcBlocos=fcb;nova.fcMortos=mor;",
      "const nova=normCfg(x.cfg),ri=riPreserva(cfg.ri,nova.ri),mor=fcOk?fcMortosUne(cfg.fcMortos,nova.fcMortos):nova.fcMortos,fcb=fcOk?fcBlocosPreserva(cfg.fcBlocos,nova.fcBlocos,mor):nova.fcBlocos,fch=fcOk?fcHojeUne(cfg.fcHoje,nova.fcHoje):nova.fcHoje,republica=JSON.stringify(ri)!==JSON.stringify(nova.ri)||JSON.stringify(fcb)!==JSON.stringify(nova.fcBlocos)||JSON.stringify(mor)!==JSON.stringify(nova.fcMortos)||JSON.stringify(fch)!==JSON.stringify(nova.fcHoje);\n      nova.ri=ri;nova.fcBlocos=fcb;nova.fcMortos=mor;nova.fcHoje=fch;")
troca("const rc0=normCfg(x.cfg),mor=fcMortosUne(cfg.fcMortos,rc0.fcMortos),fcb=fcBlocosPreserva(cfg.fcBlocos,rc0.fcBlocos,mor);\n      if(JSON.stringify(fcb)!==JSON.stringify(cfg.fcBlocos)||JSON.stringify(mor)!==JSON.stringify(cfg.fcMortos)){\n        cfg.fcBlocos=fcb;cfg.fcMortos=mor;if(!fcb.some(b=>b.id===cfg.fcAtivo&&!b.fim))cfg.fcAtivo=fcb.some(b=>b.id===rc0.fcAtivo&&!b.fim)?rc0.fcAtivo:null;\n        saveL('cbr_cfg',cfg);changed=true;estDirty=true}",
      "const rc0=normCfg(x.cfg),mor=fcMortosUne(cfg.fcMortos,rc0.fcMortos),fcb=fcBlocosPreserva(cfg.fcBlocos,rc0.fcBlocos,mor),fch=fcHojeUne(cfg.fcHoje,rc0.fcHoje);\n      if(JSON.stringify(fcb)!==JSON.stringify(cfg.fcBlocos)||JSON.stringify(mor)!==JSON.stringify(cfg.fcMortos)||JSON.stringify(fch)!==JSON.stringify(cfg.fcHoje)){\n        cfg.fcBlocos=fcb;cfg.fcMortos=mor;cfg.fcHoje=fch;if(!fcb.some(b=>b.id===cfg.fcAtivo&&!b.fim))cfg.fcAtivo=fcb.some(b=>b.id===rc0.fcAtivo&&!b.fim)?rc0.fcAtivo:null;\n        saveL('cbr_cfg',cfg);changed=true;estDirty=true}")
troca("['fc','Flashcards',[['Atalhos dos flashcards','fc',[['← / →','Cartão anterior / próximo'],['Esc','Sair do bloco (salva para continuar depois)']]]]]",
      "['fc','Flashcards',[['Atalhos dos flashcards','fc',[['Espaço','Virar o cartão (frente / verso)'],['Enter','Próximo cartão'],['G','Abrir / fechar imagem do cartão'],['← / →','Cartão anterior / próximo'],['Esc','Sair do bloco (salva para continuar depois)']]]]]")
ini = js.index("const FC0=()=>")
fim = js.index("// ---- painel ----")
js = js[:ini] + open(f"{R}/build/flashcards.js", encoding="utf8").read() + "\n\n" + js[fim:]

# Painel: célula "Foco até a prova (CBR)" em primeiro (build/foco.js), mesmo com pnOrd salvo e sem respostas (1.35.0)
troca("const PN_BOXES=[['resumo',", "const PN_BOXES=[['foco','Foco até a prova (CBR)',()=>vFoco()],['resumo',")
troca("return [...sv,...ids.filter(i=>!sv.includes(i))]};", "return (r=>sv.includes('foco')?r:['foco',...r.filter(i=>i!=='foco')])([...sv,...ids.filter(i=>!sv.includes(i))])};")

# 1.35.1: área seg ganha nome mais amplo (bioestatística, informática e IA entram nela; o id continua seg)
troca("{id:'seg',nome:'Segurança do paciente',kw:['seguranca']}", "{id:'seg',nome:'Segurança, qualidade e estatística',kw:['seguranca','estatistica','informatica']}")
troca("if(!log.length)return `<div class=\"card\">Responda algumas questões para o painel aparecer.</div>`+vIncidencia();", "if(!log.length)return vFoco()+`<div class=\"card\">Responda algumas questões para o painel aparecer.</div>`+vIncidencia();")
# aba Semana (substitui o artefato "Minha Semana", 21/10/2026)
troca("let sess=null,tela='hoje',sub=null;", "let sess=null,tela='notas',sub=null;")
troca("aplicaTema();render();iniciaSync();", "if(typeof fcMigraFundidos==='function')fcMigraFundidos('save');aplicaTema();smkIni();render();iniciaSync();smAtalhosInicia();")
# Atalhos aguardam o primeiro resultado de progresso, inclusive o caminho de erro/offline.
troca("if(!db)return;", "if(!db){smSyncResolve();return;}")
troca("function setSync(s){syncSt=s;const el=$('#sync');if(!el)return;\n  el.className=s;el.querySelector('span').textContent={ok:'Sincronizado',saving:'Salvando…',err:'Sem conexão, tentando de novo',local:'Só neste aparelho'}[s]}",
      "function syncErroTxt(e){return typeof RadioFila!=='undefined'?RadioFila.descreveErro(e):(window.BCBR?.limiteMsg||'Sem internet')}\nfunction setSync(s,e){syncSt=s;if(typeof RD!=='undefined'){if(e)RD.erro=syncErroTxt(e);else if(s==='ok')RD.erro=''}if(typeof RadioFila!=='undefined'){RadioFila.atualizaUI();return}const el=$('#sync');if(!el)return;el.className=s;el.querySelector('span').textContent={ok:'Sincronizado',saving:'Salvando…',err:'Sem internet',local:'Local'}[s]||s}")
troca("DB.collection('cbr').onSnapshot(s=>mergeRemote(s.docs),()=>setSync('err'));",
      "if(typeof RadioFila!=='undefined'){RadioFila.conectaProgresso({get:()=>({all,over,cfg,cards,fcs,ia,pon,fcAv,uimg,metodo,metoU,estU,resetAt,dirty,estDirty,hk,wkKey,packLog}),setEstDirty:v=>{estDirty=!!v},applyEstado:p=>{over=p.over||over;cfg=normCfg(p.cfg||cfg);estU=p.u||estU;resetAt=p.resetAt||resetAt;saveL('cbr_over',over);saveL('cbr_cfg',cfg);saveL('cbr_u',estU);saveL('cbr_reset',resetAt)},mergeLogItems:its=>{let m=false;const ix=new Map(all.map(l=>[l.q+'|'+l.t,l]));its.forEach(a=>{const k=a[0]+'|'+a[1],ex=ix.get(k);if(!ex){const l=unpackLog(a);all.push(l);ix.set(k,l);m=true}else if(a[6]&&!ex.x){ex.x=1;m=true}});if(m)saveL('cbr_log',all);return m},mergeFcs:s=>{let m=false;Object.entries(s).forEach(([id,v])=>{if(!fcs[id]||(v[5]||0)>(fcs[id][5]||0)){fcs[id]=v;m=true}});if(m)saveL('cbr_fcs',fcs);return m},mergeCards:its=>{let m=false;const ix=new Map(cards.map(c=>[c.id,c]));its.forEach(a=>{const ex=ix.get(a[0]);if(!ex){const c={id:a[0],f:a[1],v:a[2],tg:a[3],u:a[4],x:a[5]};cards.push(c);ix.set(c.id,c);m=true}else if((a[4]||0)>(ex.u||0)){Object.assign(ex,{f:a[1],v:a[2],tg:a[3],u:a[4],x:a[5]});delete ex._rs;m=true}});if(m)saveL('cbr_cards',cards);return m},mergeAv:its=>{let m=false;if(typeof fcAv!=='undefined')Object.entries(its).forEach(([id,r])=>{if(r&&(!fcAv[id]||(r.u||0)>(fcAv[id].u||0))){fcAv[id]=r;m=true}});if(m)saveL('cbr_fcav',fcAv);return m},mergePon:mp=>{let m=false;Object.entries(mp).forEach(([id,v])=>{if(v&&(!pon[id]||(v.u||0)>(pon[id].u||0))){pon[id]=v;m=true}});if(m)saveL('cbr_pon',pon);return m},mergeIa:mp=>{let m=false;Object.entries(mp).forEach(([id,v])=>{if(v&&!ia[id]){ia[id]=v;m=true}});if(m)saveL('cbr_ia',ia);return m},applyMetodo:p=>{metodo=p.t;metoU=p.u||metoU;saveL('cbr_metodo',{t:metodo,u:metoU});lerManual(metodo)},mergeUimg:(id,d)=>{if(!uimg[id]){uimg[id]=d;saveL('cbr_uimg',uimg);return true}return false},onHidratou:()=>{if(typeof fcMigraFundidos==='function')fcMigraFundidos('dirty');aplicaEdTodas();all.sort((a,b)=>a.t-b.t);recalc();aplicaNomes();reArea();aplicaTema();if(tela!=='quiz'&&tela!=='fcstudy')render()}});await RadioFila.pronto();if(window._fcMigPend){const mp=window._fcMigPend;delete window._fcMigPend;(mp.s||[]).forEach(k=>dirty.add('s:'+k));if(mp.av)dirty.add('av:0');if(mp.est){estDirty=true;estU=Date.now();saveL('cbr_u',estU)}if(dirty.size||estDirty)RadioFila.persisteProgresso();}}\n    DB.collection('cbr').onSnapshot(s=>{mergeRemote(s.docs);smSyncResolve()},e=>{setSync('err',e);smSyncResolve()});")
troca("}catch(e){setSync('err')}\n}", "}catch(e){setSync('err',e);smSyncResolve()}\n}")
troca("qa:'a',smdel:'f'", "qa:'a',smdel:'f',smurg:'u'")
troca("smdel:'Apagar a tarefa selecionada'", "smdel:'Apagar a tarefa selecionada',smurg:'U = urgente (tarefa selecionada)'")
troca("sem:['smdel']", "sem:['smdel','smurg']")
troca("const TABS=[['hoje','Hoje'],", "const TABS=[['hoje','Hoje'],['semana','Semana'],")
troca("const base=TABS.map(t=>t[0]),o=(cfg.tabs||[]).filter(k=>base.includes(k));", "const base=TABS.map(t=>t[0]),o=(cfg.tabs||[]).filter(k=>base.includes(k));if(o.length&&!o.includes('semana'))o.splice(Math.max(0,o.indexOf('hoje'))+1,0,'semana');")
# 1.65.0: fila durável em IndexedDB antes de tentar enviar; confirmação só após sha novo; backoff 403/429
troca("function persist(wk){\n  saveL('cbr_log',all);saveL('cbr_over',over);saveL('cbr_cfg',cfg);saveL('cbr_cards',cards);saveL('cbr_fcs',fcs);saveL('cbr_ia',ia);saveL('cbr_pon',pon);if(typeof fcAv!=='undefined')saveL('cbr_fcav',fcAv);\n  if(wk&&wk!=='_est')dirty.add(wk);\n  if(!wk||wk==='_est'){estU=Date.now();saveL('cbr_u',estU)}\n  estDirty=true;saveL('cbr_reset',resetAt);\n  clearTimeout(flushT);flushT=setTimeout(flush,700);\n}",
      "function persist(wk){\n  saveL('cbr_log',all);saveL('cbr_over',over);saveL('cbr_cfg',cfg);saveL('cbr_cards',cards);saveL('cbr_fcs',fcs);saveL('cbr_ia',ia);saveL('cbr_pon',pon);if(typeof fcAv!=='undefined')saveL('cbr_fcav',fcAv);\n  if(wk&&wk!=='_est')dirty.add(wk);\n  const mudouEst=!wk||wk==='_est'||(typeof RadioFila!=='undefined'&&RadioFila.estadoMudou(over,cfg,resetAt));\n  if(mudouEst){estU=Date.now();saveL('cbr_u',estU);estDirty=true;}\n  saveL('cbr_reset',resetAt);\n  if(typeof RadioFila!=='undefined')RadioFila.persisteProgresso(wk);\n  clearTimeout(flushT);flushT=setTimeout(flush,700);\n}")
troca("async function flush(){\n  if(!DB)return;setSync('saving');\n  try{",
      "async function flush(){\n  if(!DB)return false;\n  if((window.BCBR?.pausaAte||0)>Date.now()){setSync('err',{limite:true,ate:BCBR.pausaAte});if(typeof RadioFila!=='undefined')RadioFila.aoFalhar?.({limite:true,ate:BCBR.pausaAte});return false;}\n  const tk=(()=>{try{return localStorage.getItem('bcbr_gh_token')||''}catch(e){return ''}})();\n  if(window.BCBR?.chaveErro&&(!window.BCBR.chaveErroToken||window.BCBR.chaveErroToken===tk)){setSync('err',{chave:true,status:window.BCBR.chaveErroStatus||401});return false;}\n  if(flush._voo)return flush._voo;\n  setSync('saving');\n  flush._voo=(async()=>{\n  try{")
troca("if(estDirty){estDirty=false;await col.doc('estado').set({over,cfg,u:estU,resetAt})}\n    for(const wk of [...dirty]){dirty.delete(wk);",
      "if(estDirty){const rev=typeof RadioFila!=='undefined'?RadioFila.revProgresso('estado'):0;await col.doc('estado').set({over,cfg,u:estU,resetAt});if(typeof RadioFila==='undefined'||RadioFila.revProgresso('estado')===rev){estDirty=false;if(typeof RadioFila!=='undefined'){RadioFila.confirmaProgresso?.('estado',rev);RadioFila.marcaEstadoLimpo?.(over,cfg,resetAt);}}}\n    for(const wk of [...dirty]){const rev=typeof RadioFila!=='undefined'?RadioFila.revProgresso(wk):0;")
troca("else await col.doc('log_'+wk).set({items:all.filter(l=>wkKey(l.t)===wk).map(packLog)})}\n    setSync('ok');\n  }catch(e){setSync('err');clearTimeout(retryT);retryT=setTimeout(flush,15000)}\n}",
      "else await col.doc('log_'+wk).set({items:all.filter(l=>wkKey(l.t)===wk).map(packLog)});\n      if(typeof RadioFila==='undefined'||RadioFila.revProgresso(wk)===rev){dirty.delete(wk);if(typeof RadioFila!=='undefined')RadioFila.confirmaProgresso?.(wk,rev);}}\n    setSync(dirty.size||estDirty?'pend':'ok');if((dirty.size||estDirty)&&!(window.BCBR?.pausaAte>Date.now())&&!(window.BCBR?.chaveErro&&(!window.BCBR.chaveErroToken||window.BCBR.chaveErroToken===tk))&&navigator.onLine!==false){clearTimeout(flushT);flushT=setTimeout(flush,0);}return true;\n  }catch(e){setSync('err',e);if(typeof RadioFila!=='undefined')RadioFila.aoFalhar(e);else{const atraso=Math.max(15000,(window.BCBR?.pausaAte||0)-Date.now()+500);clearTimeout(retryT);retryT=setTimeout(flush,atraso)}return false}\n  finally{flush._voo=null}\n  })();\n  return flush._voo;\n}")
troca("function mergeRemote(docs){\n  primeiro=false;",
      "function mergeRemote(docs){\n  const _dAntes=dirty.size,_eAntes=estDirty;\n  primeiro=false;")
troca("over=x.over||{};cfg=nova;aplicaNomes();estU=x.u;saveL('cbr_u',estU);reArea();aplicaTema();changed=true;",
      "const mn=estDirty&&window.BCBR?.mergeProgressoDoc?BCBR.mergeProgressoDoc('estado',{over,cfg,u:estU,resetAt},{over:x.over||{},cfg:nova,u:x.u,resetAt:x.resetAt||0}):null;\n      over=mn?mn.over:(x.over||{});cfg=mn?mn.cfg:nova;aplicaNomes();estU=mn?mn.u:x.u;saveL('cbr_u',estU);reArea();aplicaTema();changed=true;")
troca("const rc0=normCfg(x.cfg),mor=fcMortosUne(cfg.fcMortos,rc0.fcMortos),fcb=fcBlocosPreserva(cfg.fcBlocos,rc0.fcBlocos,mor),fch=fcHojeUne(cfg.fcHoje,rc0.fcHoje);\n      if(JSON.stringify(fcb)!==JSON.stringify(cfg.fcBlocos)||JSON.stringify(mor)!==JSON.stringify(cfg.fcMortos)||JSON.stringify(fch)!==JSON.stringify(cfg.fcHoje)){\n        cfg.fcBlocos=fcb;cfg.fcMortos=mor;cfg.fcHoje=fch;if(!fcb.some(b=>b.id===cfg.fcAtivo&&!b.fim))cfg.fcAtivo=fcb.some(b=>b.id===rc0.fcAtivo&&!b.fim)?rc0.fcAtivo:null;\n        saveL('cbr_cfg',cfg);changed=true;estDirty=true}\n      else if((x.u||0)<estU)estDirty=true;",
      "const rc0=normCfg(x.cfg);\n      if(estDirty&&window.BCBR?.mergeProgressoDoc){const mn=BCBR.mergeProgressoDoc('estado',{over,cfg,u:estU,resetAt},{over:x.over||{},cfg:rc0,u:x.u||0,resetAt:x.resetAt||0});const nc=normCfg(mn.cfg);if(!nc.fcBlocos.some(b=>b.id===nc.fcAtivo&&!b.fim))nc.fcAtivo=nc.fcBlocos.some(b=>b.id===rc0.fcAtivo&&!b.fim)?rc0.fcAtivo:null;if(JSON.stringify(mn.over)!==JSON.stringify(over)||JSON.stringify(nc)!==JSON.stringify(cfg)){over=mn.over;cfg=nc;aplicaNomes();reArea();aplicaTema();saveL('cbr_over',over);saveL('cbr_cfg',cfg);changed=true}}else{const mor=fcMortosUne(cfg.fcMortos,rc0.fcMortos),fcb=fcBlocosPreserva(cfg.fcBlocos,rc0.fcBlocos,mor),fch=fcHojeUne(cfg.fcHoje,rc0.fcHoje);if(JSON.stringify(fcb)!==JSON.stringify(cfg.fcBlocos)||JSON.stringify(mor)!==JSON.stringify(cfg.fcMortos)||JSON.stringify(fch)!==JSON.stringify(cfg.fcHoje)){cfg.fcBlocos=fcb;cfg.fcMortos=mor;cfg.fcHoje=fch;if(!fcb.some(b=>b.id===cfg.fcAtivo&&!b.fim))cfg.fcAtivo=fcb.some(b=>b.id===rc0.fcAtivo&&!b.fim)?rc0.fcAtivo:null;saveL('cbr_cfg',cfg);changed=true;estDirty=true}else if((x.u||0)<estU)estDirty=true;}")
troca("  });\n  const lc={};",
      "  });\n  if(typeof fcMigraFundidos==='function'&&fcMigraFundidos('dirty'))changed=true;\n  const lc={};")
troca("if(changed){aplicaEdTodas();", "if(typeof RadioFila!=='undefined')RadioFila.reconciliaRemoto(docs,{all,cards,fcs,pon,ia,dirty,wkKey,hk});\n  if(changed){aplicaEdTodas();")
troca("if(dirty.size||estDirty)flush();else setSync('ok');", "if(typeof RadioFila!=='undefined'){if(dirty.size>_dAntes||(!_eAntes&&estDirty)||changed)RadioFila.persisteProgresso();else if(!dirty.size&&!estDirty)RadioFila.marcaEstadoLimpo(over,cfg,resetAt);}\n  if((dirty.size||estDirty)&&!(typeof flush==='function'&&flush._voo))flush();else if(!dirty.size&&!estDirty)setSync('ok');")
troca("fc:vFc,fcstudy:vFcStudy}[tela];", "fc:vFc,fcstudy:vFcStudy,semana:vSemana,tarefas:vTarefas,notas:vNotas}[tela];")
troca("  ${metaProvaCard()}${chipsHoje(agendados)}", "  ${smCardHoje()}${metaProvaCard()}${chipsHoje(agendados)}")
# aba Questões à direita da Semana: último bloco em andamento + troca de bloco + atalhos (22/10/2026)
troca("['semana','Semana'],", "['semana','Semana'],['questoes','Questões'],")
troca("o.splice(Math.max(0,o.indexOf('hoje'))+1,0,'semana');", "o.splice(Math.max(0,o.indexOf('hoje'))+1,0,'semana');if(o.length&&!o.includes('questoes'))o.splice(o.indexOf('semana')+1,0,'questoes');")
troca("['semana','Semana'],['questoes','Questões'],", "['semana','Calendário'],['tarefas','Tarefas'],['notas','Notas'],['questoes','Questões'],")
troca("base.forEach(k=>{if(!o.includes(k))o.push(k)});return o.map", "for(const [k,antes] of [['tarefas','semana'],['notas','tarefas']]){if(o.length&&!o.includes(k))o.splice(o.indexOf(antes)+1,0,k)}base.forEach(k=>{if(!o.includes(k))o.push(k)});return o.map")
# 1.50.0: página Preliminares; desde 1.50.4 é página especial de Notas (pasta Laudos), sem aba própria
# 1.50.1: "Chave dos laudos" na aba Config > Geral (campo, salvar, testar, remover)
troca("function cfgGeral(){", "function cfgGeral(){return cfgGeralOrig()+prelCfgHtml()} function cfgGeralOrig(){")
troca("quiz:vQuiz,", "quiz:vQuizQ,questoes:vQuestoes,")
troca("function go(t,s){tela=t;", "function go(t,s){if(tela==='notas'&&typeof ntAntes==='function')ntAntes();if(tela==='notas'&&t!=='notas'&&typeof ntLaudosDesmonta==='function')ntLaudosDesmonta();if(t==='preliminares'){ntPrelAbre();return}if(t==='banco-laudos'){ntLaudosAbre();return}if(t==='notas-laudos'){ntLaudosAbre(true);return}if(t==='questoes'&&qAbre())return;if(t==='fc'&&!s&&fcAbre())return;if(t==='tarefas')smkIni();tela=t;")
troca("const ativa=tela==='quiz'||tela==='fim'?'':", "const ativa=tela==='quiz'?'questoes':tela==='fim'?'':")
troca("$('#app').innerHTML=f();", "qPinta(f());if(typeof cfgPainelPinta==='function')cfgPainelPinta();")
# 1.85.0: Configurações vira botão (engrenagem) com painel flutuante, em vez de aba; go('config') abre o painel
troca("['banco','Banco'],['config','Config']];", "['banco','Banco']];")
troca("function go(t,s){", "function go(t,s){if(t==='config'){cfgPainelAbre();return}")
troca("tela=t;sub=s??null;render();scrollTo(0,0)}", "tela=t;sub=s??null;if(typeof telaSalva==='function')telaSalva();render();scrollTo(0,0)}")   # 1.89.1: lembra a aba para o F5
# atalhos do zoom configuráveis (Config > Atalhos)
troca("if(e.key==='Escape')zClose();else if(e.key==='ArrowRight')zStep(1);else if(e.key==='ArrowLeft')zStep(-1);else if(e.key==='+'||e.key==='=')zScale(1.4);else if(e.key==='-')zScale(1/1.4);else if(e.key==='0')zFit();return}",
      "if(e.key==='Escape')zClose();else if(keyIs(e,'znext'))zStep(1);else if(keyIs(e,'zprev'))zStep(-1);else if(keyIs(e,'zin')||(KEY('zin')==='+'&&e.key==='='))zScale(1.4);else if(keyIs(e,'zout'))zScale(1/1.4);else if(keyIs(e,'zfit'))zFit();return}")
js = open(f"{R}/build/personalrad.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/foco.js", encoding="utf8").read() + "\n\n" + js
js = js + "\n\n" + open(f"{R}/build/questoes.js", encoding="utf8").read()
js = js + "\n\n" + open(f"{R}/build/cascata.js", encoding="utf8").read()   # 1.89.0: seletor em cascata (Estudar e Flashcards)
js = js + "\n\n" + open(f"{R}/build/retoma-tela.js", encoding="utf8").read()   # 1.89.1: F5 volta para a aba onde estava
# reordenar cartões arrastando (22/10/2026): botões de restaurar em Config + arrastar/segurar (build/layout.js)
troca("${layoutUI()}${pesosUI()}", "${layoutUI()}${ordemUI()}${pesosUI()}")
js = js + "\n\n" + open(f"{R}/build/layout.js", encoding="utf8").read()
js = open(f"{R}/build/sync-fila.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/sync-notas.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/interpretar.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/semana.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/notas.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/notas2.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/preliminares.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/recuperacao.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/busca.js", encoding="utf8").read() + "\n\n" + open(f"{R}/build/offline.js", encoding="utf8").read() + "\n\n" + js  # antes do código do app: estado e notas existem no primeiro render

open(f"{R}/app.js", "w", encoding="utf8").write(f"// Banco CBR app {VERSAO} — gerado por build/montar.py a partir do artefato (não editar à mão)\n" + js)

css = open(f"{R}/build/extra.css", encoding="utf8").read() + open(f"{R}/build/semana.css", encoding="utf8").read() + open(f"{R}/build/questoes.css", encoding="utf8").read() + open(f"{R}/build/layout.css", encoding="utf8").read() + open(f"{R}/build/notas.css", encoding="utf8").read() + open(f"{R}/build/preliminares.css", encoding="utf8").read() + open(f"{R}/build/laudos.css", encoding="utf8").read() + open(f"{R}/build/cascata.css", encoding="utf8").read()
pwa = ('<link rel="manifest" href="manifest.webmanifest"><link rel="icon" href="icon.svg"><link rel="apple-touch-icon" href="apple-touch-icon.png">'
       '<meta name="theme-color" content="#2f2923" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#4a3320" media="(prefers-color-scheme: light)"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'
       f'<link rel="stylesheet" href="vendor/kit-ui/kit-ui.css?v={VERSAO}">')
head = head.replace("<style>", pwa + "<style>", 1).replace("</style>", css + "</style>", 1)
# versão pequena ao lado do título
assert head.count("</svg>Radio</div>") == 1
head = head.replace("</svg>Radio</div>", f'</svg>Radio<small class="versao">v{VERSAO}</small></div>')
open(f"{R}/index.html", "w", encoding="utf8").write(head + f'\n<script>window.BCBR_VERSAO="{VERSAO}"</script><script src="vendor/kit-ui/kit-ui.js?v={VERSAO}" defer></script><script src="shim.js?v={VERSAO}"></script>\n</body></html>\n')
open(f"{R}/versao.txt", "w", encoding="utf8").write(VERSAO)  # o app confere ao abrir (atualização instantânea)
sw_path = f"{R}/sw.js"
sw = open(sw_path, encoding="utf8").read()
sw, n = re.subn(r'^const VERSAO = "[^"]+";', f'const VERSAO = "bcbr-{VERSAO}";', sw, count=1, flags=re.M)
assert n == 1, f"esperava 1 declaração const VERSAO em sw.js, achei {n}"
open(sw_path, "w", encoding="utf8").write(sw)
print("ok: app.js", len(js), "bytes · index.html", VERSAO)
