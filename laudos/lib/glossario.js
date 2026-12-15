// Motor das Notas Laudos: laudo -> alterações -> lugar no mapa, sem IA. Puro (sem DOM, sem rede): testável em node.
import { MAPA } from "./glossario-mapa.js";
import { dividirLaudo, itensConclusao, paragrafoAlterado } from "./secoes.js";
import { textoDoParagrafo } from "./laudo2notion.js";
import { regioesDoExame } from "./areas.js";

// ---------- mapa ----------
// extras = [{id, pai, nome, termos}] (nós criados pela IA ou à mão); nomes = {id: nome}; termosMais = {id: [termo simples]}
export function lerMapa(texto = MAPA, { extras = [], nomes = {}, termosMais = {} } = {}) {
  const nos = new Map(), pilha = [];
  const por = (id, nome, pai, termos) => {
    const generico = /^~/.test(termos || "");
    const p = pai ? nos.get(pai) : null;
    const no = { id, nome: nomes[id] || nome, pai: pai || "", pagina: p ? p.pagina : id, filhos: [], generico,
      re: termos ? new RegExp(String.raw`(?:^|[^a-z0-9])(?:${termos.replace(/(^|\|)~/g, "$1")})`, "g") : null };
    nos.set(id, no);
    p?.filhos.push(id);
  };
  for (const linha of texto.split("\n")) {
    if (!linha.trim()) continue;
    const nivel = (linha.length - linha.trimStart().length) / 2;
    const [id, nome, ...resto] = linha.trim().split(" | ");
    pilha.length = nivel;
    por(id, nome, pilha[nivel - 1] || "", resto.join(" | "));
    pilha[nivel] = id;
  }
  for (const x of extras) if (x?.id && !nos.has(x.id) && nos.has(x.pai)) por(x.id, x.nome, x.pai, (x.termos || []).map(termoSeguro).filter(Boolean).join("|"));
  for (const [id, ts] of Object.entries(termosMais)) {
    const no = nos.get(id), t = (ts || []).map(termoSeguro).filter(Boolean);
    if (no && t.length) no.mais = new RegExp(String.raw`(?:^|[^a-z0-9])(?:${t.join("|")})`, "g");
  }
  return nos;
}
// termo vindo da IA ou dele: palavras simples ("*" = qualquer final), nunca regex solta
export function termoSeguro(t) {
  const x = plano(t).replace(/,/g, " ").replace(/\s+/g, " ").trim();
  return x.replace(/[^a-z0-9]/g, "").length < 4 ? "" : x.split(" ").map((w) => w.replace(/[^a-z0-9]/g, "")).filter(Boolean).join("[a-z]* ");
}
export const caminho = (nos, id) => { const r = []; for (let n = nos.get(id); n; n = nos.get(n.pai)) r.unshift(n.nome); return r; };

// ---------- texto ----------
// sem acento, minúsculo, só letras/números e vírgula separada (a vírgula limita o alcance dos termos)
export const plano = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/(\d)[.,](\d)/g, "$1$2").replace(/[;()]/g, ",").replace(/[^a-z0-9,]+/g, " ").replace(/\s*,[\s,]*/g, " , ").trim();
export const frases = (t) => String(t || "").split(/(?<=[a-zà-ú)\]%])(?<!(?:^|[^a-zà-ú])(?:dra?|sra?|profa?|enf))[.!?]+(?=\s|$)|[\r\n]+/i).map((x) => x.trim()).filter((x) => x.length > 3);
const NEGA = /(?:^|[^a-z])(?:sem(?! duvida)|nao(?! (?:se descart|rot|obstrut|calcific|especif|transfix|recent|puntif|complic|desviad|aument|pode|totalment|completament))|ausencia(?! de (?:opacific|fluxo|contrast|enchiment))|ausentes?|negativ[oa]s? para|descartad[oa]s?|livres?|na suspeita de|(?:pouco |menos )provave(?:l|is)|improvave(?:l|is))(?![a-z])[^]*?(?= , (?:com |compativ|sugest|suger|poden|associad|notand|observand|caracteri|inferind|relacion|determinan|mas |porem|contudo|exceto|de aspecto|medindo)| (?:mas|porem|contudo|exceto|salvo) |$)/g;
const semNegacao = (p) => p.replace(NEGA, " , ");
const NORMAL = /(?:morfologia|configuracao|dimensoes|calibre|contornos|aspecto|densidade|sinal|aeracao|transparencia|espessura|forma|situacao|amplitude)[^,]{0,60}(?:preservad|normal|normais|habitual|habituais|conservad|anatomic)|dentro d[oa]s? padroes de normalidade|(?:preservad[oa]s?|normais|normal|habitua(?:l|is)|livres|simetric|permeave(?:l|is)|pervi[oa])s?$|dentro d[oa]s? (?:limites|normalidade)|nao ha|limites da normalidade/;

// ---------- classificar ----------
const EXPLICA = { cavernoma: ["microhem", "hip", "neo-ind", "adv"], diasquise: ["schwannoma", "hipoperf"], olivar: ["schwannoma", "waller"], mening: ["calc-base", "calc-resid", "neo-ind"],
  "nod-tir": ["calc-resid"], bocio: ["calc-resid"], "calc-tons": ["calc-resid", "adenoide"], "calc-base": ["calc-resid"], neurocist: ["calc-resid"], "aterom-car": ["calc-resid"],
  "estenose-ic": ["calc-resid", "aterom-car", "aterom-ic"], "aterom-ic": ["calc-resid", "calc-base", "aterom-car"], conchas: ["septo"], "var-sei": ["nervo-opt", "silencioso"], "sinus-aguda": ["sinus", "ostiomeatal"], "sinus-cronica": ["sinus-aguda", "sinus", "ostiomeatal"],
  atrofia: ["hidro", "assim-ventr", "sulcos-prom", "ventric-dil"], hidro: ["ventric-dil", "assim-ventr"], hpn: ["hidro", "edema-cer", "atrofia", "ventric-dil", "sulcos-prom"], "sulcos-prom": ["ventric-dil"],
  microangio: ["focos-sb", "lacunar"], em: ["microangio", "focos-sb"], 
  torus: ["lingua"], macroadenoma: ["neo-ind", "microadenoma", "sela-out", "lesao-sel"], microadenoma: ["lesao-sel"], "cisto-pineal": ["ventric-tum", "coroide"],
  "prega-vocal": ["laringe", "hipofar"], "avc-antigo": ["avc-agudo", "atrofia"], "ln-meta": ["ln-aum", "ln-reac", "ln-necro"], "ln-necro": ["ln-aum", "ln-reac"],
  schwannoma: ["perineural", "massa-orb"], "oclusao-ic": ["estenose-car"], craniotomia: ["hsd", "hed", "higroma", "realce-mening"], "glomus-tem": ["jugular-tem"], "tum-globo": ["globo"], "ca-nasofar": ["nasofar"],
  "tum-odont": ["cisto-mand"], "sal-het": ["sialoaden"], graves: ["musc-orb"], "massa-orb": ["nervo-opt"], dvp: ["sulcos-prom", "ventric-dil", "hidro", "assim-ventr"] };
// o diagnóstico absorve o detalhe só dentro da mesma frase (não liga achado à conclusão)
const ABSORVE = { virchow: ["microangio", "focos-sb", "dem-out"] };
// Nós que afirmam suspeita ou doença maligna: o texto precisa dizer isso; "inespecífico", "indeterminado", "provavelmente benigno" ou "estável" os impedem
const SUSPEITOS = new Set(["ln-meta", "meta-cer", "calota-meta", "meta-vert", "ca-tir", "ca-nasofar", "ln-linfoma", "tum-globo", "linfoma-snc", "recidiva"]);
const DURO = /metast|secundari|carcinom|linfoma|malign/;      // diagnóstico dito com todas as letras
// o texto afirma ou admite a doença com todas as letras ("suspeito para metástase", "não se descartando neoplasia")
const EXPLICITO = /(?:suspeit|compativ|sugest|nao se descart|nao pode(?:m)? (?:ser )?descart|nao (?:se )?(?:pode )?afast)\w*[^,]{0,40}(?:metast|neoplas|linfoma|carcinom|malign)/;
const HEDGE = /inespecific|indetermin|a esclarecer|esclarecimento|provavelmente benign|aspecto benign|favorece benign|baixa suspeita|reaciona/;
const CALMA = /estavel|estabilidade|inalterad|sem alteracao (?:evolutiv|significativa)/;
// "mais comumente relacionadas a microangiopatia", "inespecíficas ... pequenas artérias": é o achado descritivo, não o diagnóstico
const SOFT = /inespecific|indetermin|eventualmente|nao preench|isoladamente|valor diagnostico|mais comumente/;
const ASSERT = /compativ|correspond|devendo|caracteriz|indicam|consistente|por microangiopat/;
// forca: 1 = só "lesão expansiva indeterminada" (vai para a IA conferir), 2 = regra, 3 = decisão dele ou da IA
// uma frase -> [{id, forca}] (pode ter mais de uma alteração); o termo mais longo ganha quando dois pegam o mesmo trecho
export function classificarFrase(nos, texto) {
  const p0 = plano(texto), p = semNegacao(p0), hedge = HEDGE.test(p0), calma = CALMA.test(p0), explicito = EXPLICITO.test(p0);
  let achados = [];
  for (const no of nos.values()) {
    for (const re of [no.re, no.mais]) {
      if (!re) continue;
      re.lastIndex = 0;
      for (const m of p.matchAll(re)) if (m[0].trim()) achados.push({ id: no.id, ini: m.index, fim: m.index + m[0].length, g: no.generico && re === no.re });
    }
  }
  achados = achados.filter((a) => !SUSPEITOS.has(a.id) || !((hedge || calma) && !explicito && !DURO.test(p.slice(a.ini, a.fim))));
  if (SOFT.test(p0)) for (const a of achados) if (a.id === "microangio" && !ASSERT.test(p.slice(Math.max(0, a.ini - 40), a.fim))) a.id = "focos-sb";
  if (achados.some((a) => !a.g)) {
    const temas = new Set(achados.filter((a) => !a.g).map((a) => nos.get(a.id).pai));
    achados = achados.filter((a) => !a.g || (!temas.has(nos.get(a.id).pai) && a.id !== "neo-ind"));
  }
  // o diagnóstico explica o detalhe: cavernoma tem hemossiderina, meningioma calcifica
  const fora = new Set(achados.flatMap((a) => [...(EXPLICA[a.id] || []), ...(ABSORVE[a.id] || [])]));
  achados = achados.filter((a) => !fora.has(a.id));
  achados.sort((a, b) => (b.fim - b.ini) - (a.fim - a.ini));
  const fica = [];
  for (const a of achados) {
    if (fica.some((f) => f.id === a.id)) continue;
    const dentro = fica.some((f) => Math.min(a.fim, f.fim) - Math.max(a.ini, f.ini) > 0.6 * (a.fim - a.ini));
    if (!dentro) fica.push(a);
  }
  return fica.sort((a, b) => a.ini - b.ini).slice(0, 4).map((a) => ({ id: a.id, forca: a.id === "neo-ind" ? 1 : 2 }));
}

// ---------- assinatura (a mesma frase com outras medidas/lados é "a mesma") ----------
const VAZIAS = new Set(("de da do das dos e a o em no na nos nas com ao aos as os um uma uns umas para por pelo pela que se ou mm cm ml cerca medindo medida medidas ate aspecto "
  + "compativel compativeis sugestivo sugestiva sugestivos sugestivas podendo representar corresponder relacionado relacionada relacionados relacionadas notam nota observa observam caracteriza "
  + "evidencia sinais direita direito esquerda esquerdo direitas direitos esquerdas esquerdos bilateral bilateralmente bilaterais discreto discreta discretos discretas leve leves pequeno pequena pequenos pequenas").split(" "));
export const palavras = (t) => [...new Set(plano(t).replace(/[,\d]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !VAZIAS.has(w)).map((w) => w.slice(0, 7)))].sort();
export function hash(t) {
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = (Math.imul(b, 33) ^ c) | 0; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
export const assinatura = (t) => hash(palavras(t).join(" "));
export function semelhanca(a, b) {
  if (!a.length || !b.length) return 0;
  const s = new Set(b);
  let n = 0;
  for (const w of a) if (s.has(w)) n++;
  return n / (a.length + b.length - n);
}

// ---------- laudo -> entradas ----------
const REGIOES = new Set(["cranio", "angio-cranio", "hipofise", "fossa", "perfusao", "seios", "mastoides", "pescoco", "laringe", "orbitas", "base", "atm", "mandibula", "boca", "salivares", "tireoide", "angio-cervical",
  "coluna-cervical", "coluna-toracica", "coluna-lombar", "coluna"]);
export const laudoEntra = (r) => !r.apagado && !!r.pars?.length
  && regioesDoExame([r.titulo, r.desc, r.exame].filter(Boolean).join(" + "), r.mod || "").some((x) => REGIOES.has(x));
const ABRE = /^\s*(?:(?:o |a )?(?:presente |atual )?(?:estudo|exame|avaliação|análise|controle)\b[^.]{0,120}?\b(?:mostra|demonstra|evidencia|revela|identifica|caracteriza|apresenta|exibe)(?:ou|m|ram)?\s*[:,]?\s*)/i;
const INUTIL = /^(?:sugere se|sugerimos|(?:e )?recomenda|correlac|controle|seguimento|a criterio|demais|restante|estudo (?:limitad|prejudic)|nota|obs|exame (?:normal|sem)|aspecto (?:normal|tomografico normal)|ausencia de|sem )|dentro d[oa]s? limites|sem alterac\w+ (?:signific|relev|evident)/;

// começo de descrição de achado mesmo sem diagnóstico ("Formação extra-axial com realce...")
const DESCREVE = /(?:^|[^a-z])(?:exceto|apesar|porem|proeminenc|dilatac|acentuac|alargament|assimetri|retificac|formac|imagem|imagens|foco|area|colec|realce|hiper|hipo|aument|reduc|presenca|preench|material|elevac|desloc|diminu|espess|perda|compromet|lesao|lesoes|nodul|massa)/;
const RODAPE = /^(?:valores? (?:de )?referencia|criterios? (?:de|para|diagnostic)|fonte |referencias?(?: bibliog|$))/;

// Laudo em frases numeradas: a = achados [{t, p (parágrafo)}], c = conclusão [{t, i (item)}]; h identifica o TEXTO (nunca o acesso).
// A resposta da IA aponta para essas posições: mudar como as frases são cortadas muda o h e o laudo volta para a fila da IA.
export function unidades(r) {
  const div = dividirLaudo(r.pars || []), a = [], c = [];
  ["achados", "comparacao", "comentarios"].flatMap((k) => div.secoes[k] || []).forEach((par, p) => {
    for (const t of frases(textoDoParagrafo(par).replace(/\s+/g, " ").trim())) a.push({ t, p });
  });
  // tabela de referência e bibliografia no fim da conclusão (ex.: critérios do Doppler) não são achados
  const conc = itensConclusao(div), fim = conc.findIndex((t) => RODAPE.test(plano(t)));
  (fim < 0 ? conc : conc.slice(0, fim)).forEach((item, i) => { for (const t of frases(item.replace(ABRE, ""))) c.push({ t, i }); });
  return { a, c, h: hash(JSON.stringify([a.map((x) => x.t), c.map((x) => x.t)])) };
}
const util = (t) => { const p = plano(t); return !INUTIL.test(p) && !!semNegacao(p).replace(/[ ,]/g, ""); };
// frase de normalidade que as máscaras repetem em todo laudo
const ROTINA = /sem (?:evidencias? de |sinais de |outras )?(?:particularidade|altera|anormalidade)|nao (?:demonstra|apresenta|mostra|ha|se observa)\w* (?:[a-z]+ )?(?:anormalidade|altera)|viabilidade do parenquima|estruturas da linha media|(?:^| )tipo i de de ?lano|olfator\w* simetric\w* , tipo ii? de|(?:scheltens|koedam|erica)[ ,]+[01]$|na suspeita de |envoltorios meninge/;
const normal = (t) => { const p = plano(t); if (ROTINA.test(p) && !/(?:les[ao]|nodul|espessament|hipers|hipodens|porem|exceto|apesar)/.test(p)) return true; return (NORMAL.test(p) || /(?:^| )integr[oa]s?(?: |$)/.test(p)) && !DESCREVE.test(semNegacao(p)); };
const ponto = (t) => (/[.!?:]$/.test(t) ? t : t + ".");
const maiuscula = (t) => t[0].toUpperCase() + t.slice(1);
// frases [{t, p}] -> texto; parágrafos diferentes em linhas diferentes
const juntar = (l, k) => l.map((x, n) => (n ? (x[k] === l[n - 1][k] ? " " : "\n") : "") + ponto(maiuscula(x.t))).join("");

// "a lesão", "o referido nódulo", "em torno do coágulo": fala de algo já descrito
const COISA = "(?:lesao|lesoes|nodulo|massa|formacao|colecao|cisto|tumor|hematoma|coagulo|processo expansivo|imagem)";
const RETOMA = new RegExp(`(?:^|[^a-z])(?:[ao]s?|d[ao]s?|n[ao]s?|pel[ao]s?|est[ae]|ess[ae]|dest[ae]|dess[ae]|nest[ae]|referid[ao]|mesm[ao]|tal) (?:referid[ao] |mesm[ao] )?${COISA}(?![a-z])`);
const CONTINUA = /^(?:apresenta|mostra|exibe|possui|mede|medindo|determina|promove|exerce|causa|associa|associad|com |apos |ha |nota se|observa se|tem |estende|envolve|contata|infiltra|invade|realca|realce|restri|hiper|hipo|bem delimit|mal delimit|contorn|margen|sem |nao (?:ha|apresenta|se|realca|determina))/;
// negativa que descreve a lesão ("Sem realce", "Não há efeito de massa") e não um órgão
const NEGA_LESAO = /^(?:sem|nao (?:ha|se|apresenta|realca|determina|foi)|ausencia)(?![a-z])[^]*(?:realce|restric|efeito|edema|calcific|invas|infiltr|compress|eros|plano|sinais|fluxo|sangr)/;
const AVANCADA = /perfus|espectrosc|colina|acetil|anisotrop|tractogra|tensorial|difusao/;
const PODE = /(?:^|[^a-z])(?:pode(?:m|ndo|ria)?|associac\w+ com|diagnostico diferencial|nao (?:se )?(?:pode|afast))(?![a-z])/;
const lado = (p) => { const d = /(?:^| )direit/.test(p), e = /(?:^| )esquerd/.test(p); return d === e ? 0 : d ? 1 : -1; };

// -> [{chave, acc, texto (conclusão), achados, nos: [ids], forca, sig, pal, q}]
// decisoes = {assinatura: id | "" (ignorar)}; parecidas = [{pal, id}] (as mesmas decisões, para frase quase igual)
// laudos = respostas da IA por laudo {h: [[ids, [posições da conclusão], [posições dos achados], qualidade 1-3]]}; dele = só as decisões dele
export function entradasDoLaudo(nos, r, { decisoes = {}, parecidas = [], laudos = {}, dele = {} } = {}) {
  const { a, c, h } = unidades(r), out = [];
  const procura = (pal, sig, { decisoes = {}, parecidas = [] }) => {
    let id = decisoes[sig], m = 0;
    if (id === undefined) for (const d of parecidas) { const s = semelhanca(pal, d.pal); if (s >= 0.8 && s > m) { m = s; id = d.id; } }
    return id !== undefined && (id === "" || nos.has(id)) ? id : undefined;
  };
  const decide = (texto, regras = { decisoes, parecidas }) => {
    const pal = palavras(texto), sig = hash(pal.join(" ")), id = procura(pal, sig, regras);
    if (id !== undefined) return { pal, sig, ids: id ? [id] : [], forca: 3, fora: id === "" };
    const k = classificarFrase(nos, texto);
    return { pal, sig, ids: k.map((x) => x.id), forca: Math.max(0, ...k.map((x) => x.forca)), fora: false };
  };
  const por = (d, conc, ach, q) => {
    const chave = `${r.acc}:${d.sig}`;
    if (!out.some((e) => e.chave === chave)) out.push({ chave, acc: r.acc, texto: juntar(conc, "i"), achados: juntar(ach, "p"), nos: d.ids, forca: d.forca, sig: d.sig, pal: d.pal, ...(q ? { q } : {}) });
  };

  // 1) a IA já leu este laudo: vale a leitura dela; correção dele continua mandando
  if (laudos[h]) {
    for (const [ids, ic, ia, q] of laudos[h]) {
      const conc = ic.map((i) => c[i]).filter(Boolean), ach = ia.map((i) => a[i]).filter(Boolean);
      if (!conc.length && !ach.length) continue;
      const pal = palavras((conc.length ? conc : ach).map((x) => x.t).join(" ")), sig = hash(pal.join(" ")), id = procura(pal, sig, dele);
      const lugar = id !== undefined ? (id ? [id] : []) : ids.filter((x) => nos.has(x));
      if (id !== "") por({ pal, sig, ids: lugar, forca: lugar.length ? 3 : 0 }, conc, ach, q || 1);
    }
    return out;
  }

  // 2) regras. Conclusão: frase sem lugar próprio acompanha a anterior do mesmo item ("Cavernoma da ponte. Sangramento recente no interior.")
  const itens = [];
  for (const x of c) {
    if (!util(x.t)) continue;
    const d = decide(x.t), ant = itens.at(-1);
    if (d.fora || !d.pal.length) continue;
    if (ant && ant.fs[0].i === x.i && !d.ids.length) { ant.fs.push(x); continue; }
    itens.push({ fs: [x], d, us: [] });
  }
  for (const it of itens) if (it.fs.length > 1) { const t = it.fs.map((x) => x.t).join(". "); it.d.pal = palavras(t); it.d.sig = hash(it.d.pal.join(" ")); }
  for (const it of itens) it.lado = lado(plano(it.fs.map((x) => x.t).join(" ")));
  const us = a.map((x, n) => {
    const p = plano(x.t), nl = normal(x.t), nega = NEGA_LESAO.test(p), d = nl ? null : decide(x.t);
    return { ...x, n, plano: p, pal: palavras(x.t), nl, nega, d, lado: lado(p), retoma: RETOMA.test(p), alt: !nl && !nega && (d.ids.length > 0 || paragrafoAlterado([{ t: x.t }]) || DESCREVE.test(semNegacao(p))), it: -1 };
  });
  // palavra rara no laudo pesa mais que a que aparece em todo canto
  const df = new Map(), conj = [...us, ...itens.map((it) => ({ pal: it.d.pal }))];
  for (const x of conj) for (const w of x.pal) df.set(w, (df.get(w) || 0) + 1);
  const peso = (w) => Math.log(1 + conj.length / (df.get(w) || 1)), soma = (l) => l.reduce((s, w) => s + peso(w), 0);
  const liga = (it, u) => u.d.ids.some((x) => it.d.ids.some((y) => x === y || EXPLICA[y]?.includes(x) || EXPLICA[x]?.includes(y)));
  const nota = (it, u) => {
    const q = new Set(u.pal), comum = soma(it.d.pal.filter((w) => q.has(w)));
    let n = comum / Math.sqrt((soma(it.d.pal) || 1) * (soma(u.pal) || 1));
    if (u.d?.ids.some((x) => it.d.ids.includes(x))) n += 0.6;
    else if (u.d?.ids.some((x) => it.d.ids.some((y) => EXPLICA[y]?.includes(x) || EXPLICA[x]?.includes(y)))) n += 0.3;
    // achado e conclusão com lugares próprios e diferentes no mapa são alterações diferentes ("Keros III" não é a "sinusopatia" da conclusão)
    if (u.d?.forca >= 2 && u.d.ids.length && it.d.forca >= 2 && it.d.ids.length && !liga(it, u)) n *= 0.3;
    return it.lado * u.lado === -1 ? n * 0.4 : n;
  };
  // lesão principal = item que nomeia lesão (tumor, vaso, hemorragia...); só um item: é ele
  const EXPANDE = /lesao|nodul|massa|formac|cisto|tumor|neoplas|hematom|angiom|gliom|mening|adenom|schwan|metast|abscess|colec|carcin|linfom/;
  const principal = itens.length === 1 ? 0 : itens.findIndex((it) => EXPANDE.test(plano(it.fs[0].t)));
  let lesao = -1;                          // último item "lesão" que os achados descreveram
  us.forEach((u, n) => {
    const ant = us[n - 1], junto = ant && ant.p === u.p && ant.it >= 0;
    if (!u.alt) { if (junto && u.nega && u.pal.length) u.it = ant.it; return; }
    let m = 0, k = -1;
    itens.forEach((it, i) => {
      let s = nota(it, u);
      if (u.retoma && i === (lesao >= 0 ? lesao : principal)) s += 0.35;
      if (junto && i === ant.it) s += CONTINUA.test(u.plano) ? 0.3 : 0.12;
      if (i === principal && AVANCADA.test(u.plano)) s += 0.2;
      if (s > m) { m = s; k = i; }
    });
    if (m >= 0.2) { u.it = k; if (EXPANDE.test(u.plano) || EXPANDE.test(plano(itens[k].fs[0].t))) lesao = k; }
  });
  us.forEach((u) => { if (u.it >= 0) itens[u.it].us.push(u); });
  // conclusão que ficou sem descrição: a frase livre mais próxima; depois, a melhor mesmo já usada; sobrou um de cada: são par
  const livres = () => us.filter((u) => u.alt && u.it < 0);
  for (const [l, min] of [[livres, 0.05], [() => us.filter((u) => u.alt), 0.12]]) {
    for (const it of itens) {
      if (it.us.length) continue;
      const u = l().map((x) => [nota(it, x), x]).sort((x, y) => y[0] - x[0])[0];
      if (u && u[0] >= min) { it.us.push(u[1]); if (u[1].it < 0) u[1].it = itens.indexOf(it); }
    }
  }
  const semPar = itens.filter((it) => !it.us.length), sobra = livres();
  if (semPar.length === 1 && new Set(sobra.map((u) => u.p)).size === 1) { semPar[0].us = sobra; sobra.forEach((u) => { u.it = itens.indexOf(semPar[0]); }); }
  for (const it of itens) {
    // conclusão vaga ("lesão nodular na ponte"): o lugar vem do que os achados afirmam, nunca de hipótese nem de frase de retomada
    if (it.d.forca < 2) {
      const dito = plano(it.fs.map((x) => x.t).join(" ")), qual = HEDGE.test(dito) && !EXPLICITO.test(dito) && !DURO.test(dito);
      const ids = [...new Set(it.us.filter((u) => u.d?.forca >= 2 && !u.retoma && !PODE.test(u.plano)).flatMap((u) => u.d.ids))].filter((x) => !(qual && SUSPEITOS.has(x)));
      if (ids.length === 1) { it.d.ids = ids; it.d.forca = 2; }
    }
    por(it.d, it.fs, it.us);
  }
  // alteração descrita nos achados e que não chegou à conclusão: só quando uma regra específica reconhece
  const ja = new Set(out.flatMap((e) => e.nos.flatMap((x) => [x, ...(EXPLICA[x] || [])])));
  if (ja.has("sinus") || ja.has("sinus-aguda")) ja.add("ostiomeatal").add("sinus");
  for (const u of us) {
    if (u.it >= 0 || !u.alt || u.retoma || u.d.fora || u.d.forca < 2 || u.d.ids.every((x) => ja.has(x))) continue;
    u.d.ids.forEach((x) => ja.add(x));
    const segue = [u];
    for (let n = u.n + 1; us[n] && us[n].p === u.p && us[n].it < 0 && (us[n].nega || (us[n].alt && !us[n].d.ids.length && CONTINUA.test(us[n].plano))); n++) segue.push(us[n]);
    por(u.d, [], segue);
  }
  return out;
}

// ---------- melhores exemplos e repetidos ----------
const RICO = /\d+\s*(?:x\s*\d+\s*)?(?:mm|cm)|realce|contraste|sinal|densidade|atenua|difus|restric|contorno|margen|efeito|medindo|extens/g;
// nota do exemplo: imagem, descrição completa, par achado + conclusão; laudo telegráfico ou prolixo demais perde
export function notaExemplo(e, r = {}) {
  const imgs = Math.max(r.nImagens || 0, r.imgs?.length || 0, r.imgsLocais || 0);
  const tam = e.achados.length;
  return (imgs ? 3 : 0) + (e.achados && e.texto ? 3 : 0) + Math.min(3, new Set(plano(e.achados).match(RICO) || []).size)
    + (tam > 80 && tam < 600 ? 2 : tam > 40 ? 1 : 0) + (r.fav ? 4 : 0) + (e.fixo ? 50 : 0) + (e.q ? 2 * e.q : 0) - (tam > 900 ? 2 : 0);
}
// entradas de um nó -> {principais: [grupo], escondidos: [grupo]}; grupo = {melhor, outros}
export function agrupar(entradas, regs, { corte = 0.5, mostrar = 5 } = {}) {
  const ord = entradas.map((e) => ({ e, n: notaExemplo(e, regs.get(e.acc)), pal: palavras(e.texto + " " + e.achados) })).sort((a, b) => b.n - a.n);
  const grupos = [];
  for (const x of ord) {
    const g = grupos.find((k) => semelhanca(k.pal, x.pal) >= corte);
    if (g) g.outros.push(x.e); else grupos.push({ melhor: x.e, outros: [], pal: x.pal, n: x.n });
  }
  return { principais: grupos.slice(0, mostrar), escondidos: grupos.slice(mostrar) };
}
// jeitos de descrever: por médico, até 2 redações diferentes entre si
export function jeitos(entradas, regs, porMedico = 2) {
  const m = new Map();
  for (const e of [...entradas].sort((a, b) => notaExemplo(b, regs.get(b.acc)) - notaExemplo(a, regs.get(a.acc)))) {
    const med = regs.get(e.acc)?.medico || "Sem assinatura", l = m.get(med) || m.set(med, []).get(med);
    const pal = palavras(e.texto + " " + e.achados);
    if (l.length < porMedico && !l.some((x) => semelhanca(x.pal, pal) > 0.6)) l.push({ e, pal });
  }
  return [...m].map(([medico, l]) => ({ medico, exemplos: l.map((x) => x.e) })).sort((a, b) => a.medico.localeCompare(b.medico, "pt-BR"));
}

// ---------- edições dele: junta item a item, vale o "em" mais novo (desfazer = {apagado: true, em}) ----------
const CAMPOS = ["decisoes", "nomes", "fixos", "ocultos", "imgs"];
export function juntarEdicoes(a, b) {
  const out = { v: 1 };
  for (const c of CAMPOS) {
    out[c] = {};
    for (const x of [a?.[c], b?.[c]]) for (const [k, v] of Object.entries(x || {})) if (!out[c][k] || (v.em || 0) > (out[c][k].em || 0)) out[c][k] = v;
  }
  return out;
}

// ---------- lote da IA: só frases, sem acesso, nome, data nem médico ----------
const DATA = /\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b|\b(?:19|20)\d{2}\b|\b\d{6,}\b/g;
const PESSOA = /(?<![A-Za-zÀ-ú])(?:[Dd][Rr][Aa]?|[Ss][Rr][Aa]?|[Dd]outora?|[Pp]aciente|PACIENTE|[Nn]ome|CRM)(?![A-Za-zÀ-ú])[.:]?\s*(?:(?:[A-ZÀ-Ú][\wÀ-ú]+|d[aeo]s?)\s*){0,6}/g;
export const anonimo = (t) => String(t || "").replace(DATA, "[…]").replace(PESSOA, "[…] ").replace(/\s+/g, " ").trim();
// frase sem nenhum termo de alteração (normalidade, técnica, nome solto) não entra na fila
const ALTERADO = (t) => paragrafoAlterado([{ t }]);
// frases da conclusão sem lugar no mapa (ou só genérico): uma por grupo de parecidas, das mais frequentes às raras
export function filaDe(entradas) {
  const grupos = [];
  for (const e of entradas) {
    if (e.forca >= 2 || !e.texto || e.pal.length < 2 || !ALTERADO(e.texto)) continue;
    const g = grupos.find((k) => semelhanca(k.pal, e.pal) >= 0.8);
    if (g) g.n++; else grupos.push({ sig: e.sig, pal: e.pal, n: 1, t: anonimo(e.texto) });
  }
  return grupos.sort((a, b) => b.n - a.n);
}
// laudo -> o que a IA lê: {h, e: exame, a: [[posição, parágrafo, frase]], c: [[posição, frase]]}, só achados e conclusão, anonimizados.
// Fica de fora: acesso, datas, médico, indicação clínica, técnica e frase de normalidade. null = nada alterado.
export function laudoParaIA(r) {
  const { a, c, h } = unidades(r);
  const nomes = [...new Set([r.medico, r.paciente, r.nome].filter(Boolean).join(" ").split(/[^A-Za-zÀ-ú]+/).filter((w) => w.length > 2 && !/^d[aeo]s$/i.test(w)).flatMap((w) => [w[0].toUpperCase() + w.slice(1).toLowerCase(), w.toUpperCase()]))];
  const tiraNomes = nomes.length ? new RegExp(`(?<![A-Za-zÀ-ú])(?:${nomes.join("|")})(?![A-Za-zÀ-ú])`, "g") : null;
  const limpo = (t) => { const x = anonimo(t); return tiraNomes ? x.replace(tiraNomes, "[…]") : x; };
  const vai = [];
  a.forEach((x, i) => {
    const nega = NEGA_LESAO.test(plano(x.t));
    if (nega ? vai.at(-1)?.[0] === i - 1 && a[i - 1].p === x.p : !normal(x.t) && util(x.t)) vai.push([i, x.p, limpo(x.t)]);
  });
  const conc = c.map((x, i) => [i, limpo(x.t)]).filter(([i]) => util(c[i].t) && !normal(c[i].t));
  if (!conc.length && !vai.some(([i]) => ALTERADO(a[i].t))) return null;
  return { h, e: limpo(r.titulo || "").slice(0, 60), a: vai, c: conc };
}
