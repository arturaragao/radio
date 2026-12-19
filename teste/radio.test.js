// 1.42: nome Radio e tema Sépia nítido (escuro e claro): valores pedidos, razão de contraste WCAG calculada, paleta do editor legível e nada técnico renomeado.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ler=p=>fs.readFileSync(require.resolve('../'+p),'utf8').replace(/\r\n/g,'\n');
const head=ler('fonte/artefato-head.html'),css=ler('build/notas.css');
const lum=h=>{const c=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const razao=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
const vars=txt=>Object.fromEntries([...txt.matchAll(/--([\w-]+):(#[0-9a-fA-F]{6})/g)].map(m=>[m[1],m[2].toLowerCase()]));
// os quatro blocos de tema da cabeça: padrão (escuro), claro por preferência do sistema, claro forçado, escuro forçado
const bloco=sel=>{const i=head.indexOf(sel);assert.ok(i>=0,sel);return vars(head.slice(i,head.indexOf('}',head.indexOf('color-scheme',i))))};
const T={escuro:bloco(':root{\n --bg'),claro:bloco(':root[data-theme="light"]{'),escuroForcado:bloco(':root[data-theme="dark"]{'),claroSistema:bloco('@media (prefers-color-scheme:light){:root:not([data-theme="dark"]){')};

test('Tema Sépia nítido 1.42: valores pedidos nos dois temas e nos quatro blocos',()=>{
  const pedido={escuro:{bg:'#221e1a',band:'#2f2923',card:'#2f2923',card2:'#3a332b',tx:'#faf4ea',mut:'#d6c8b4',bd:'#463d34',pri:'#f0a75a'},
    claro:{bg:'#f6efe4',card:'#fffaf2',card2:'#f1e7d8',tx:'#2b2520',mut:'#6b5d4f',bd:'#e3d6c3',pri:'#b8742f'}};
  for(const [k,v] of Object.entries(pedido.escuro)){assert.equal(T.escuro[k],v,'escuro --'+k);assert.equal(T.escuroForcado[k],v,'escuro forçado --'+k)}
  for(const [k,v] of Object.entries(pedido.claro)){assert.equal(T.claro[k],v,'claro --'+k);assert.equal(T.claroSistema[k],v,'claro (sistema) --'+k)}
  assert.deepEqual(T.escuro,T.escuroForcado);assert.deepEqual(T.claro,T.claroSistema);
});

test('Tema Sépia nítido 1.42: contraste WCAG >= 4,5 (calculado) nos dois temas',()=>{
  for(const nome of ['escuro','claro']){
    const t=T[nome];
    for(const fg of ['tx','mut','pri-tx','ok','bad','warn','f','m','d'])for(const bg of ['bg','card','card2'])
      assert.ok(razao(t[fg],t[bg])>=4.5,`${nome}: --${fg} sobre --${bg} = ${razao(t[fg],t[bg]).toFixed(2)}`);
    assert.ok(razao(t['on-pri'],t.pri)>=4.5,`${nome}: --on-pri sobre --pri = ${razao(t['on-pri'],t.pri).toFixed(2)}`);
    assert.ok(razao(t.ok,t.okbg)>=4.5&&razao(t.tx,t.okbg)>=4.5,nome+': estado ok');
    assert.ok(razao(t.bad,t.badbg)>=4.5&&razao(t.tx,t.badbg)>=4.5,nome+': estado erro');
    assert.ok(razao(t.ptx,t.pbg)>=4.5,nome+': aviso (pbg)');
    assert.ok(razao('#ffffff',t.band)>=4.5,nome+': texto branco do cabeçalho sobre --band');
  }
});

test('Tema Sépia nítido 1.42: paleta de cores do editor (--ntc-/--ntb-) legível no escuro e no claro',()=>{
  const paleta=tema=>{const m=css.match(new RegExp(':root\\[data-theme="'+tema+'"\\] \\.nt-ed[^\\{]*\\{([^}]+)\\}'));assert.ok(m,'paleta '+tema);return vars(m[1])};
  const escuro=paleta('dark'),claro=paleta('light');
  for(const [nome,p,t] of [['escuro',escuro,T.escuro],['claro',claro,T.claro]]){
    const textos=Object.keys(p).filter(k=>k.startsWith('ntc-')),fundos=Object.keys(p).filter(k=>k.startsWith('ntb-'));
    assert.equal(textos.length,9,nome);assert.equal(fundos.length,9,nome);
    for(const k of textos)for(const bg of ['bg','card','card2'])assert.ok(razao(p[k],t[bg])>=4.5,`${nome}: --${k} sobre --${bg} = ${razao(p[k],t[bg]).toFixed(2)}`);
    for(const k of fundos)assert.ok(razao(t.tx,p[k])>=4.5,`${nome}: texto sobre --${k} = ${razao(t.tx,p[k]).toFixed(2)}`);
  }
});

test('Nome Radio 1.42: título, cabeçalho, manifest e tela de configuração; nada técnico foi renomeado',()=>{
  const index=ler('index.html'),man=JSON.parse(ler('manifest.webmanifest')),v=ler('versao.txt').trim().replace(/\./g,'\\.');
  assert.match(index,/<title>Radio<\/title>/);assert.match(index,new RegExp(`<\\/svg>Radio<small class="versao">v${v}<\\/small><\\/div>`));
  assert.equal(man.name,'Radio');assert.equal(man.short_name,'Radio');assert.equal(man.theme_color,'#2f2923');assert.equal(man.background_color,'#221e1a');
  assert.match(index,/<meta name="theme-color" content="#2f2923" media="\(prefers-color-scheme: dark\)">/);
  assert.match(index,/<meta name="theme-color" content="#4a3320" media="\(prefers-color-scheme: light\)">/);
  assert.doesNotMatch(index,/<title>Banco CBR/);assert.doesNotMatch(index,/<\/svg>Banco CBR/);
  const shim=ler('shim.js');assert.match(shim,/<h2>Radio — (?:entrar|configurar este aparelho)<\/h2>/);
  // repositório, chaves e arquivos continuam com os nomes antigos
  assert.match(shim,/REPO = "arturaragao\/banco-cbr-app"/);assert.match(shim,/tk: "bcbr_gh_token"/);assert.match(ler('sw.js'),/const REPO = "arturaragao\/banco-cbr-app"/);
  assert.ok(fs.existsSync(require.resolve('../vendor/tiptap.js')));
});

test('Paleta de cores 1.43: as variáveis de cor valem na barra (a paleta fica fora do .nt-ed) e o contorno das amostras tem contraste >= 3:1 nos dois temas',()=>{
  assert.equal((css.match(/\.nt-barra\{--ntc-cinza/g)||[]).length,4,'--ntc-/--ntb- declaradas em .nt-ed e em .nt-barra, nos 4 blocos de tema');
  assert.match(css,/\.nt-amo\{[^}]*border:2px solid color-mix\(in srgb,var\(--tx\) 55%,transparent\)/,'contorno da amostra: --tx a 55 %');
  const mistura=(a,b,k)=>'#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*k+parseInt(b.slice(i,i+2),16)*(1-k)).toString(16).padStart(2,'0')).join('');
  for(const nome of ['escuro','claro']){
    const t=T[nome],borda=mistura(t.tx,t.card,.55);
    assert.ok(razao(borda,t.card)>=3,`${nome}: contorno da amostra sobre --card = ${razao(borda,t.card).toFixed(2)}`);
    assert.ok(razao(borda,t.bg)>=3,`${nome}: contorno da amostra sobre --bg = ${razao(borda,t.bg).toFixed(2)}`);
  }
});

test('1.45: Salvo e sincronizacao ficam na mesma linha do titulo, inclusive no celular',()=>{
  const index=ler('index.html'),css=ler('build/extra.css');
  const hr=index.match(/<div class="hr">([\s\S]*?)<\/div><\/div>\s*<div class="rd-topo">/)?.[1];
  assert.ok(hr,'linha do cabecalho encontrada');
  assert.match(hr,/id="sync"/);assert.match(hr,/id="rd_sync"/);
  assert.doesNotMatch(index,/<div class="rd-topo"><button type="button" id="rd_sync"/);
  assert.match(css,/\.hr #rd_sync[^}]*white-space:nowrap/);
  assert.match(css,/@media\(max-width:520px\)[\s\S]*?\.hr\{gap:6px;min-width:0\}/);
});

test('1.60.0: aba Questões abre no tema escuro e demais abas no tema claro por padrão',()=>{
  const vm=require('node:vm');
  const app=ler('app.js');
  const i0=app.indexOf('// ===== tema claro/escuro ====='),i1=app.indexOf('// ===== persistência:',i0);
  assert.ok(i0>=0&&i1>i0,'bloco de tema encontrado em app.js');
  const fn=app.slice(i0,i1);
  const rIni=app.indexOf('function render(){');
  assert.ok(rIni>=0,'render encontrado em app.js');
  assert.match(app.slice(rIni,rIni+80),/aplicaTema\(\);/,'render chama aplicaTema antes de pintar #app');
  const bt={textContent:'',title:'',ariaLabel:''};
  const doc={documentElement:{dataset:{},style:{setProperty(){}}}};
  const ctx=vm.createContext({cfg:{tema:'auto',fs:93},tela:'notas',document:doc,$:s=>s==='#tg'?bt:null,localStorage:{getItem:()=>null},saveL(){},persist(){}});
  vm.runInContext(fn,ctx);
  for(const t of ['notas','tarefas','semana','hoje','painel','estudar','fc','banco','config']){
    ctx.tela=t;ctx.aplicaTema();
    assert.equal(doc.documentElement.dataset.theme,'light',`aba ${t} deve abrir no claro por padrão`);
  }
  for(const t of ['questoes','quiz','fim']){
    ctx.tela=t;ctx.aplicaTema();
    assert.equal(doc.documentElement.dataset.theme,'dark',`aba ${t} deve abrir no escuro por padrão`);
  }
  ctx.tela='notas';ctx.aplicaTema();
  assert.equal(doc.documentElement.dataset.theme,'light','sair de Questões volta ao claro');
  ctx.cfg.tema='escuro';ctx.tela='notas';ctx.aplicaTema();
  assert.equal(doc.documentElement.dataset.theme,'dark','escolha manual escuro vale nas outras abas');
  ctx.cfg.tema='claro';ctx.tela='questoes';ctx.aplicaTema();
  assert.equal(doc.documentElement.dataset.theme,'light','escolha manual claro vale em Questões');
});
