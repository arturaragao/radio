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
export const frases = (t) => String(t || "").split(/(?<=[a-zà-ú)\]%])[.!?]+(?=\s|$)|[\r\n]+/i).map((x) => x.trim()).filter((x) => x.length > 3);
const NEGA = /(?:^|[^a-z])(?:sem(?! duvida)|nao(?! (?:rot|obstrut|calcific|especif|transfix|recent|puntif|complic|desviad|aument|pode|totalment|completament))|ausencia(?! de (?:opacific|fluxo|contrast|enchiment))|ausentes?|negativ[oa]s? para|descartad[oa]s?|livres?)(?![a-z])[^]*?(?= , (?:com |compativ|sugest|suger|poden|associad|notand|observand|caracteri|inferind|relacion|determinan|mas |porem|contudo|exceto|de aspecto|medindo)| (?:mas|porem|contudo|exceto|salvo) |$)/g;
const semNegacao = (p) => p.replace(NEGA, " , ");
const NORMAL = /(?:morfologia|dimensoes|calibre|contornos|aspecto|densidade|sinal|aeracao|transparencia|espessura|forma|situacao|amplitude)[^,]{0,60}(?:preservad|normal|normais|habitual|habituais|conservad|anatomic)|(?:preservad|normais|normal|habitua(?:l|is)|livres|simetric|permeave(?:l|is)|pervi[oa])s?$|dentro d[oa]s? (?:limites|normalidade)|nao ha|limites da normalidade/;

// ---------- classificar ----------
// forca: 1 = só "lesão expansiva indeterminada" (vai para a IA conferir), 2 = regra, 3 = decisão dele ou da IA
// uma frase -> [{id, forca}] (pode ter mais de uma alteração); o termo mais longo ganha quando dois pegam o mesmo trecho
export function classificarFrase(nos, texto) {
  const p = semNegacao(plano(texto));
  let achados = [];
  for (const no of nos.values()) {
    for (const re of [no.re, no.mais]) {
      if (!re) continue;
      re.lastIndex = 0;
      for (const m of p.matchAll(re)) if (m[0].trim()) achados.push({ id: no.id, ini: m.index, fim: m.index + m[0].length, g: no.generico && re === no.re });
    }
  }
  if (achados.some((a) => !a.g)) {
    const temas = new Set(achados.filter((a) => !a.g).map((a) => nos.get(a.id).pai));
    achados = achados.filter((a) => !a.g || (!temas.has(nos.get(a.id).pai) && a.id !== "neo-ind"));
  }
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
const REGIOES = new Set(["cranio", "angio-cranio", "hipofise", "fossa", "perfusao", "seios", "mastoides", "pescoco", "laringe", "orbitas", "base", "atm", "mandibula", "boca", "salivares", "tireoide", "angio-cervical"]);
export const laudoEntra = (r) => !r.apagado && !!r.pars?.length
  && regioesDoExame([r.titulo, r.desc, r.exame].filter(Boolean).join(" + "), r.mod || "").some((x) => REGIOES.has(x));
const ABRE = /^\s*(?:(?:o |a )?(?:presente |atual )?(?:estudo|exame|avaliação|análise|controle)\b[^.]{0,120}?\b(?:mostra|demonstra|evidencia|revela|identifica|caracteriza|apresenta|exibe)(?:ou|m|ram)?\s*[:,]?\s*)/i;
const INUTIL = /^(?:sugere se|sugerimos|recomenda|correlac|controle|seguimento|a criterio|demais|restante|estudo (?:limitad|prejudic)|nota|obs|exame (?:normal|sem)|aspecto (?:normal|tomografico normal)|ausencia de|sem )|dentro d[oa]s? limites|sem alterac\w+ (?:signific|relev|evident)/;

// começo de descrição de achado mesmo sem diagnóstico ("Formação extra-axial com realce...")
const DESCREVE = /(?:^|[^a-z])(?:formac|imagem|imagens|foco|area|colec|realce|hiper|hipo|aument|reduc|presenca|preench|material)/;
const RODAPE = /^(?:valores? (?:de )?referencia|criterios? (?:de|para|diagnostic)|fonte |referencias?(?: bibliog|$))/;

// -> [{chave, acc, texto (conclusão), achados, nos: [ids], forca, sig, pal}]
// decisoes = {assinatura: id | "" (ignorar)}; parecidas = [{pal, id}] (as mesmas decisões, para frase quase igual)
export function entradasDoLaudo(nos, r, { decisoes = {}, parecidas = [] } = {}) {
  const div = dividirLaudo(r.pars || []);
  const pars = ["achados", "comparacao", "comentarios"].flatMap((c) => div.secoes[c] || [])
    .map((p) => ({ t: textoDoParagrafo(p).replace(/\s+/g, " ").trim(), alt: paragrafoAlterado(p) })).filter((p) => p.t);
  for (const p of pars) {
    p.nos = [...new Set(frases(p.t).filter((f) => !NORMAL.test(plano(f))).flatMap((f) => classificarFrase(nos, f).map((x) => x.id)))];
    p.alt ||= p.nos.length > 0 || frases(p.t).some((f) => { const x = plano(f); return !NORMAL.test(x) && DESCREVE.test(semNegacao(x)); });
  }
  const out = [], usados = new Set();
  const decide = (texto) => {
    const pal = palavras(texto), sig = hash(pal.join(" "));
    let id = decisoes[sig];
    if (id === undefined) {
      let m = 0;
      for (const d of parecidas) { const s = semelhanca(pal, d.pal); if (s >= 0.8 && s > m) { m = s; id = d.id; } }
    }
    if (id !== undefined && (id === "" || nos.has(id))) return { pal, sig, ids: id ? [id] : [], forca: 3, fora: id === "" };
    const c = classificarFrase(nos, texto);
    return { pal, sig, ids: c.map((x) => x.id), forca: Math.max(0, ...c.map((x) => x.forca)), fora: false };
  };
  // tabela de referência e bibliografia no fim da conclusão (ex.: critérios do Doppler) não são achados
  const conc = itensConclusao(div), fim = conc.findIndex((t) => RODAPE.test(plano(t)));
  const itens = (fim < 0 ? conc : conc.slice(0, fim)).flatMap((item) => frases(item.replace(ABRE, ""))).flatMap((f) => {
    const p = plano(f);
    if (INUTIL.test(p) || !semNegacao(p).replace(/[ ,]/g, "")) return [];
    const d = decide(f);
    return d.fora || !d.pal.length ? [] : [{ f, d, par: -1 }];
  });
  // descrição de cada item: 1) parágrafo alterado do mesmo nó ou de palavras próximas; 2) sobrou: o que ainda não foi usado
  // e cita ao menos o mesmo lugar ("frontal"); 3) sobrou um item e um parágrafo: são um do outro
  const nota = (it, i) => semelhanca(it.d.pal, palavras(pars[i].t)) + (pars[i].nos.some((x) => it.d.ids.includes(x)) ? 1 : 0);
  const casar = (minimo, soLivres) => {
    for (const it of itens) {
      if (it.par >= 0) continue;
      let m = minimo;
      pars.forEach((q, i) => { if (q.alt && !(soLivres && usados.has(i))) { const n = nota(it, i); if (n >= m && (it.par < 0 || n > m)) { m = n; it.par = i; } } });
    }
    for (const it of itens) if (it.par >= 0) usados.add(it.par);
  };
  casar(0.12, false); casar(0.04, true);
  const semPar = itens.filter((it) => it.par < 0), livres = pars.map((q, i) => i).filter((i) => pars[i].alt && !usados.has(i));
  if (semPar.length === 1 && livres.length === 1) { semPar[0].par = livres[0]; usados.add(livres[0]); }
  for (const { f, d, par } of itens) {
    const frase = /[.!?]$/.test(f) ? f : f + ".";
    out.push({ chave: `${r.acc}:${d.sig}`, acc: r.acc, texto: frase[0].toUpperCase() + frase.slice(1), achados: par < 0 ? "" : recorte(nos, pars[par].t, d.ids), nos: d.ids, forca: d.forca, sig: d.sig, pal: d.pal });
  }
  // alteração descrita nos achados e que não chegou à conclusão: só quando uma regra específica reconhece
  const ja = new Set(out.flatMap((e) => e.nos));
  pars.forEach((q, i) => {
    if (usados.has(i) || !q.alt) return;
    for (const f of frases(q.t)) {
      if (NORMAL.test(plano(f))) continue;
      const d = decide(f);
      if (d.fora || d.forca < 2 || d.ids.every((x) => ja.has(x))) continue;
      d.ids.forEach((x) => ja.add(x));
      out.push({ chave: `${r.acc}:${d.sig}`, acc: r.acc, texto: "", achados: f + (/[.!?]$/.test(f) ? "" : "."), nos: d.ids, forca: d.forca, sig: d.sig, pal: d.pal });
    }
  });
  return out;
}
// parágrafo longo com vários assuntos: só as frases do mesmo nó
function recorte(nos, t, ids) {
  const fs = frases(t);
  if (fs.length < 4) return t;
  const boas = fs.filter((f) => classificarFrase(nos, f).some((x) => ids.includes(x.id)));
  return boas.length ? boas.join(". ") + "." : t;
}

// ---------- melhores exemplos e repetidos ----------
const RICO = /\d+\s*(?:x\s*\d+\s*)?(?:mm|cm)|realce|contraste|sinal|densidade|atenua|difus|restric|contorno|margen|efeito|medindo|extens/g;
// nota do exemplo: imagem, descrição completa, par achado + conclusão; laudo telegráfico ou prolixo demais perde
export function notaExemplo(e, r = {}) {
  const imgs = Math.max(r.nImagens || 0, r.imgs?.length || 0, r.imgsLocais || 0);
  const tam = e.achados.length;
  return (imgs ? 3 : 0) + (e.achados && e.texto ? 3 : 0) + Math.min(3, new Set(plano(e.achados).match(RICO) || []).size)
    + (tam > 80 && tam < 600 ? 2 : tam > 40 ? 1 : 0) + (r.fav ? 4 : 0) + (e.fixo ? 50 : 0) - (tam > 900 ? 2 : 0);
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
const PESSOA = /\b(?:dr|dra|sr|sra|doutor|doutora|paciente|crm)\b\.?\s*(?:[A-ZÀ-Ú][\wÀ-ú]+\s*){0,5}/gi;
export const anonimo = (t) => String(t || "").replace(DATA, "[…]").replace(PESSOA, "[…] ").replace(/\s+/g, " ").trim();
// sem lugar (ou só genérico) -> uma frase por grupo de parecidas, das mais frequentes às raras
// nós muito repetidos e sem frase-modelo (ou que dobraram desde a última) -> até 4 exemplos diferentes
// frase sem nenhum termo de alteração (normalidade, técnica, nome solto) não vai para a IA
const ALTERADO = (t) => paragrafoAlterado([{ t }]);
export function montarLote(nos, entradas, regs, { modelos = {}, max = 150, minimo = 8, maxModelos = 25 } = {}) {
  const grupos = [];
  for (const e of entradas) {
    if (e.forca >= 2 || !e.texto || e.pal.length < 2 || !ALTERADO(e.texto)) continue;
    const g = grupos.find((k) => semelhanca(k.pal, e.pal) >= 0.8);
    if (g) g.n++; else grupos.push({ sig: e.sig, pal: e.pal, n: 1, t: anonimo(e.texto), chute: e.nos[0] || "" });
  }
  grupos.sort((a, b) => b.n - a.n);
  const porNo = new Map();
  for (const e of entradas) if (e.forca >= 2) for (const id of e.nos) (porNo.get(id) || porNo.set(id, []).get(id)).push(e);
  const repetidos = [...porNo].filter(([id, l]) => l.length >= Math.max(minimo, 2 * (modelos[id]?.n || 0))).sort((a, b) => b[1].length - a[1].length).slice(0, maxModelos)
    .map(([id, l]) => ({ id, n: l.length, ex: agrupar(l.filter((e) => e.achados && e.texto), regs, { mostrar: 4 }).principais.map((g) => [anonimo(g.melhor.achados).slice(0, 450), anonimo(g.melhor.texto).slice(0, 220)]) }))
    .filter((x) => x.ex.length > 1);
  return { classificar: grupos.slice(0, max).map(({ sig, t, chute, pal, n }) => ({ sig, t: t.slice(0, 260), pal, n, ...(chute ? { chute } : {}) })), modelos: repetidos, restam: Math.max(0, grupos.length - max) };
}
