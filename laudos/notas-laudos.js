// Notas Laudos: glossário das alterações gerado do Banco de Laudos (mesmo IndexedDB e Drive), no formato das Notas.
// Sem IA no uso: o lugar de cada alteração sai de lib/glossario.js; a IA só entra pelo lote que ele pedir (repo privado, glossario/).
// Nunca gravar nº de acesso no repo: edições usam hash da entrada ou a assinatura da frase.
import CONFIG from "./config.js";
import * as db from "./lib/db.js";
import { sincronizar, imagemDe } from "./lib/nuvem.js";
import * as drive from "./lib/drive.js?v=2.8.0";
import { comExtensao, procurarExtensao, aoChegarNovos } from "./lib/ponte.js";
import { MAPA } from "./lib/glossario-mapa.js";
import { linkAtlas } from "./lib/atlas-mapa.js";
import { lerMapa, caminho, entradasDoLaudo, laudoEntra, agrupar, jeitos, filaDe, laudoParaIA, unidades, semelhanca, plano, hash, juntarEdicoes } from "./lib/glossario.js";
import { initVisor, abrirVisor, visorAberto } from "./ui/visor.js";

const MOTOR = "5";                         // subir quando as regras de lib/glossario.js mudarem o resultado
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const lerLocal = (k, p) => { try { return JSON.parse(localStorage.getItem(k)) ?? p; } catch { return p; } };
const gravarLocal = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const dataBr = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
const nImgs = (r) => Math.max(r?.nImagens || 0, r?.imgs?.length || 0, r?.imgsLocais || 0);
const respiro = () => new Promise((ok) => setTimeout(ok, 0));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const SETA = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4 2.2L8.6 6L4 9.8Z" fill="currentColor"/></svg>';

let ac = null;
const urls = new Map();                    // "acesso_i" -> URL do blob já aberto
export function desmontarNotasLaudos() {
  if (!ac) return;
  ac.abort(); ac = null;
  aoChegarNovos(null);
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
}

export async function montarNotasLaudos(raiz, host = {}) {
  desmontarNotasLaudos();
  ac = new AbortController();
  const { signal } = ac, vivo = () => !signal.aborted;
  const barra = document.getElementById("nt_barra"), naBarra = !!barra && getComputedStyle(barra).display !== "none";
  const topo = '<div class="bl-topo-bar"><h2>Notas Laudos <small id="nl_info" aria-live="polite"></small></h2></div>';
  if (naBarra) barra.innerHTML = topo;
  raiz.innerHTML = `<div class="bl-root nl">${naBarra ? "" : topo}
  <div class="nl-topo"><div class="nl-abas" role="tablist" id="nl_abas"></div><input type="search" id="nl_q" placeholder="Buscar alteração, achado ou conclusão" aria-label="Buscar nas Notas Laudos"></div>
  <div id="nl_lista" class="nl-lista"><p class="nl-vazio">Organizando os laudos…</p></div>
  <aside id="nl_laudo" class="nl-laudo" aria-label="Laudo inteiro" hidden></aside>
  <div id="nl_menu" class="nl-menu" hidden></div>
  <dialog id="nl_dlg" class="bl-dialog nl-dlg"></dialog>
  <div id="nl_toast" class="nl-toast" role="status" hidden></div>
  <div id="bl_visor" class="bl-visor"><img alt=""><button type="button" class="vb" id="bl_vFechar" aria-label="Fechar">×</button><button type="button" class="vb" id="bl_vAnt" aria-label="Anterior">‹</button><button type="button" class="vb" id="bl_vProx" aria-label="Próxima">›</button><div id="bl_vCont" class="bl-vcont"></div></div></div>`;
  const $ = (id) => raiz.querySelector(`#nl_${id}`) || document.getElementById(`nl_${id}`);
  const ouvir = (el, ev, f, o = {}) => el.addEventListener(ev, f, { signal, ...o });
  initVisor(raiz, signal);
  drive.configurar(lerLocal("app.clienteId", "") || CONFIG.clienteId);
  drive.prepararLogin();

  // ---------- estado ----------
  let ia = (await db.lerMeta("nl.ia", null)) || {};
  // campos de estrutura (ordem, pai, criados, escondidos, modelos) além dos do motor; a edição mais nova de cada chave vence
  const EXTRAS = ["estrutura", "criados", "ordem", "escondidos", "modelos"];
  const junta = (a, b) => {
    const o = juntarEdicoes(a, b);
    for (const c of EXTRAS) { o[c] = {}; for (const x of [a?.[c], b?.[c]]) for (const [k, v] of Object.entries(x || {})) if (!o[c][k] || (v.em || 0) > (o[c][k].em || 0)) o[c][k] = v; }
    return o;
  };
  let ed = junta(await db.lerMeta("nl.edicoes", null), null);
  let lidosIA = 0, nos, regs = new Map(), porAcc = new Map(), porNo = new Map(), fila = [], foraN = 0;
  let aba = lerLocal("app.nlAba", "cr"), q = "", carregado = false;
  const abertos = new Set(lerLocal("app.nlAbertos", []));
  const manual = lerLocal("app.nlManual", {});            // hash da entrada -> true/false: escolha dele no toggle do achado (vence o padrão)
  let foco = null, ultimoDesfaz = null, edita = null, seg = null, hold = null, escondidosLi = [];
  const vivas = (c) => Object.entries(ed[c]).filter(([, v]) => !v.apagado);
  const tem = (c, k) => !!ed[c][k] && !ed[c][k].apagado;
  const hDe = (e) => hash(e.chave);
  // estrutura dele sobre o mapa: nós criados, mudança de pai, escondidos e ordem (a edição dele vence a da IA)
  function aplicarEstrutura() {
    escondidosLi = [];
    const sob = (id, alvo) => { for (let n = nos.get(alvo); n; n = nos.get(n.pai)) if (n.id === id) return true; return false; };
    for (const [id, v] of vivas("criados").sort((a, b) => (a[1].em || 0) - (b[1].em || 0))) {
      const p = nos.get(v.pai);
      if (nos.has(id) || !p) continue;
      nos.set(id, { id, nome: tem("nomes", id) ? ed.nomes[id].nome : v.nome, pai: v.pai, pagina: p.pagina, filhos: [], generico: false, re: null, criado: true });
      p.filhos.push(id);
    }
    for (const [id, v] of vivas("estrutura")) {
      const n = nos.get(id), p = nos.get(v.pai);
      if (!n || !p || !n.pai || n.pai === v.pai || sob(id, v.pai)) continue;
      const o = nos.get(n.pai); o.filhos = o.filhos.filter((x) => x !== id);
      p.filhos.push(id); n.pai = v.pai;
    }
    const pag = (id, pg) => { const n = nos.get(id); n.pagina = pg; n.filhos.forEach((f) => pag(f, pg)); };
    for (const n of [...nos.values()]) if (!n.pai) pag(n.id, n.id);
    const some = (id) => { const n = nos.get(id); n.filhos.slice().forEach(some); nos.delete(id); };
    for (const [id] of vivas("escondidos")) {
      const n = nos.get(id);
      if (!n || !n.pai) continue;
      escondidosLi.push({ id, nome: n.nome, pagina: n.pagina, onde: caminho(nos, n.pai).slice(1).join(" › ") });
      const o = nos.get(n.pai); o.filhos = o.filhos.filter((x) => x !== id); some(id);
    }
    for (const [pai, v] of vivas("ordem")) {
      const p = nos.get(pai), ix = (x) => { const i = (v.ids || []).indexOf(x); return i < 0 ? 1e9 : i; };
      if (p) p.filhos = [...p.filhos].sort((a, b) => ix(a) - ix(b));
    }
  }
  const refazMapa = () => { nos = lerMapa(MAPA, { extras: ia.extras || [], termosMais: ia.termos || {}, nomes: Object.fromEntries(vivas("nomes").map(([id, v]) => [id, v.nome])) }); aplicarEstrutura(); };
  const modeloDe = (id) => (tem("modelos", id) ? ed.modelos[id] : ia.modelos?.[id]);
  // edição dele vence a da IA
  const regrasDe = () => {
    const j = { ...(ia.decisoes || {}) };
    for (const [k, v] of vivas("decisoes")) j[k] = v;
    const regra = (o) => ({ decisoes: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.id])), parecidas: Object.values(o).filter((v) => v.pal?.length) });
    return { ...regra(j), laudos: ia.laudos || {}, dele: regra(Object.fromEntries(vivas("decisoes"))) };
  };
  const versao = () => `${MOTOR}:${hash(MAPA)}:${ia.em || ""}:${hash(JSON.stringify(vivas("decisoes").map(([k, v]) => [k, v.id]).sort()))}:${hash(JSON.stringify([vivas("criados"), vivas("estrutura"), vivas("escondidos")].map((l) => l.map(([k, v]) => [k, v.pai || ""]).sort())))}`;
  const guardarCache = () => db.gravarMeta("nl.cache", { ver: versao(), itens: Object.fromEntries([...porAcc].map(([acc, e]) => [acc, { m: regs.get(acc).m, e }])) }).catch(() => {});
  refazMapa();

  async function carregar() {
    const cache = (await db.lerMeta("nl.cache", null)) || {}, serve = cache.ver === versao() ? cache.itens || {} : {};
    const R = regrasDe(), nr = new Map(), np = new Map();
    let i = 0, novos = 0, lidos = 0, t0 = performance.now();
    for (const r of await db.todos()) {
      if (!vivo()) return;
      if (r.lixeiraEm || !laudoEntra(r)) continue;
      const m = r.mudadoEm || 0, c = serve[r.acc];
      np.set(r.acc, c && c.m === m ? c.e : (novos++, entradasDoLaudo(nos, r, R)));
      if (ia.laudos?.[unidades(r).h]) lidos++;
      nr.set(r.acc, { m, medico: r.medico || "", fav: !!r.fav, nImagens: nImgs(r) });
      if (++i % 20 === 0 && performance.now() - t0 > 40) {
        if (!carregado) $("lista").innerHTML = `<p class="nl-vazio">Organizando os laudos… ${i}</p>`;
        await respiro(); t0 = performance.now();
      }
    }
    if (!vivo()) return;
    regs = nr; porAcc = np; lidosIA = lidos; carregado = true;
    if (novos || Object.keys(serve).length !== nr.size) guardarCache();
    indexar();
  }
  const todas = () => [...porAcc.values()].flat();
  function indexar() {
    porNo = new Map();
    const visiveis = todas().filter((e) => !tem("ocultos", hDe(e)));
    for (const e of visiveis) {
      e.fixo = tem("fixos", hDe(e));
      for (const id of e.nos) if (nos.has(id)) (porNo.get(id) || porNo.set(id, []).get(id)).push(e);
    }
    const semLugar = visiveis.filter((e) => e.forca < 2 && e.texto);
    fila = filaDe(semLugar);
    foraN = semLugar.length - fila.reduce((s, x) => s + x.n, 0);
  }

  // ---------- desenho ----------
  const info = (t) => { const el = $("info"); if (el) el.textContent = t || `${plural(regs.size, "exame", "exames")} · ${plural(porNo.size, "alteração", "alterações")}`; };
  const palavrasQ = () => plano(q).split(/[ ,]+/).filter(Boolean);
  const entradasDe = (id) => {
    const l = porNo.get(id) || [];
    if (!q || plano(caminho(nos, id).slice(1).join(" ")).includes(plano(q))) return l;
    const p = palavrasQ();
    return l.filter((e) => { const t = `${plano(`${e.achados} ${e.texto}`)} ${e.acc}`; return p.every((w) => t.includes(w)); });
  };
  const tog = (k, titulo, corpo, { cls = "", extra = "", abre = abertos.has(k), h = "" } = {}) =>
    `<div class="nl-t ${cls}" data-k="${esc(k)}"${h ? ` data-h="${h}"` : ""}><div class="nl-cab"><button type="button" class="nl-seta" aria-expanded="${!!abre}" aria-label="Abrir ou fechar">${SETA}</button><div class="nl-tit">${titulo}</div>${extra}</div><div class="nl-c"${abre ? "" : " hidden"}>${abre ? corpo() : ""}</div></div>`;

  const linhas = (t) => esc(t).replace(/\n/g, "<br>");
  function htmlConclusao(e, pk) {
    const total = regs.get(e.acc)?.nImagens || 0, h = hDe(e), n = total && tem("imgs", h) ? ed.imgs[h].l.length : total;
    const linha = `<span class="nl-conc">${e.texto ? linhas(e.texto) : '<i class="nl-sut">Não citado na conclusão</i>'}</span> <button type="button" class="nl-ac" data-a="copiar" data-t="${esc(e.acc)}" title="Copiar o acesso">${esc(e.acc)}</button> <button type="button" class="nl-lk" data-a="laudo" data-acc="${esc(e.acc)}">ver laudo</button>${total ? ` <span class="nl-sut">${plural(n, "imagem", "imagens")}</span>` : ""}`;
    if (!total) return `<div class="nl-t nl-folha"><div class="nl-cab"><span class="nl-seta" aria-hidden="true">•</span><div class="nl-tit">${linha}</div></div></div>`;
    return tog(`${pk}>c`, linha, () => `<div class="nl-imgs" data-acc="${esc(e.acc)}" data-h="${h}"></div>`);
  }
  function htmlExemplo(id, g) {
    const pk = `e:${id}:${g.melhor.chave}`;
    const menu = (x) => `<button type="button" class="nl-mais" data-a="menu" data-ch="${esc(x.chave)}" aria-label="Opções deste exemplo" title="Opções">⋯</button>`;
    const um = (x, k) => (x.achados ? tog(k, `${x.fixo ? '<span class="nl-sel">fixado</span> ' : ""}<span class="nl-ach">${linhas(x.achados)}</span>`, () => htmlConclusao(x, k), { extra: menu(x), h: hDe(x), abre: manual[hDe(x)] ?? !!x.texto })
      : `<div class="nl-solta">${htmlConclusao(x, k)}${menu(x)}</div>`);
    const outros = g.outros.length ? tog(`${pk}>p`, `<span class="nl-sut">+${plural(g.outros.length, "parecido", "parecidos")}</span>`,
      () => g.outros.slice(0, 60).map((x, i) => um(x, `${pk}>p${i}`)).join("") + (g.outros.length > 60 ? `<p class="nl-sut">e mais ${g.outros.length - 60}</p>` : ""), { cls: "nl-par" }) : "";
    return `<div class="nl-ex">${um(g.melhor, pk)}${outros}</div>`;
  }
  const textoDe = (a, c) => [a, c].filter(Boolean).join("\n");
  const copiar = (a, c) => `<button type="button" class="nl-lk" data-a="copiar" data-t="${esc(textoDe(a, c))}">copiar</button>`;
  function htmlNo(id) {
    const l = entradasDe(id), m = modeloDe(id);
    if (abertos.has(`j:${id}`)) {
      return `<div class="nl-jeitos">${jeitos(l, regs).map((x) => `<section><h4>${esc(x.medico)}</h4>${x.exemplos.map((e) => `<div class="nl-jeito">${e.achados ? `<p>${linhas(e.achados)}</p>` : ""}${e.texto ? `<p class="nl-jc">${linhas(e.texto)}</p>` : ""}${copiar(e.achados, e.texto)} <button type="button" class="nl-lk" data-a="laudo" data-acc="${esc(e.acc)}">ver laudo</button></div>`).join("")}</section>`).join("")}</div>`;
    }
    const modelo = m && !q ? `<div class="nl-modelo" data-no="${id}" title="Clique e segure para editar"><b>Modelo</b>${m?.achado ? `<p>${esc(m.achado)}</p>` : ""}${m?.conclusao ? `<p class="nl-jc">${esc(m.conclusao)}</p>` : ""}${m && (m.achado || m.conclusao) ? copiar(m.achado, m.conclusao) : ""}</div>` : "";
    if (!l.length) return modelo;
    const g = agrupar(l, regs);
    const mais = g.escondidos.length ? tog(`m:${id}`, `<span class="nl-sut">Ver mais ${plural(g.escondidos.length, "exemplo", "exemplos")}</span>`, () => g.escondidos.map((x) => htmlExemplo(id, x)).join(""), { cls: "nl-par" }) : "";
    return modelo + g.principais.map((x) => htmlExemplo(id, x)).join("") + mais;
  }
  const descend = (id) => nos.get(id).filhos.flatMap((f) => [f, ...descend(f)]);
  const conta = (ids) => new Set(ids.flatMap(entradasDe).map((e) => e.chave)).size;
  function htmlRamo(id, auto) {
    const no = nos.get(id), l = entradasDe(id), filhos = no.filhos.map((f) => htmlRamo(f, auto)).filter(Boolean);
    if (!l.length && !filhos.length && !no.criado) return "";
    const tema = !l.length && filhos.length > 0, k = (tema ? "t:" : "n:") + id;
    const mais = `<button type="button" class="nl-mais" data-a="menuNo" data-no="${id}" aria-label="Opções da alteração" title="Opções">⋯</button>`;
    const atlas = linkAtlas(id);
    const extra = (l.length ? `<button type="button" class="nl-lk nl-bj" data-a="jeitos" data-no="${id}" aria-pressed="${abertos.has(`j:${id}`)}">Jeitos de descrever</button>` : "")
      + (atlas ? `<a class="nl-lk nl-atlas" href="${esc(atlas)}" target="_blank" rel="noopener" title="Anatomia normal desta região no Atlas Neuro R4">Ver anatomia no Atlas</a>` : "") + mais;
    return tog(k, `<b>${esc(no.nome)}</b> <span class="nl-n">${conta([id, ...descend(id)])}</span>`, () => (l.length || no.criado ? htmlNo(id) : "") + filhos.join(""),
      { cls: tema ? "nl-tema" : "nl-no", extra, abre: auto ? tema || auto.has(id) : abertos.has(k) });
  }
  const paginas = () => [...nos.values()].filter((n) => !n.pai);

  function htmlFila() {
    const p = palavrasQ(), l = fila.filter((x) => p.every((w) => plano(x.t).includes(w)));
    return `<div class="nl-lote"><button type="button" class="nl-bt" data-a="lote">Enviar laudos para a IA</button><span class="nl-sut" id="nl_lote">${lidosIA ? `A IA já leu ${plural(lidosIA, "laudo", "laudos")} (os sem alteração não precisam). ` : "A IA ainda não leu nenhum laudo. "}Vão só achados e conclusão, sem acesso, nome, data nem médico.</span></div>
    <p class="nl-sut">Conclusões que ainda estão sem lugar:</p>
    ${l.slice(0, 200).map((x) => `<div class="nl-fi"><div>${esc(x.t)}${x.n > 1 ? ` <span class="nl-n">${x.n}</span>` : ""}</div><button type="button" class="nl-lk" data-a="mover" data-sig="${x.sig}">Mover para…</button><button type="button" class="nl-lk" data-a="ignorar" data-sig="${x.sig}">Não é alteração</button></div>`).join("") || '<p class="nl-vazio">Nada para classificar.</p>'}
    ${l.length > 200 ? `<p class="nl-sut">Mostrando 200 de ${l.length}.</p>` : ""}${foraN ? `<p class="nl-sut">${plural(foraN, "frase da conclusão ficou", "frases da conclusão ficaram")} de fora por não citar nenhuma alteração.</p>` : ""}`;
  }
  function pinta() {
    if (!vivo()) return;
    const y = scrollY, pg = paginas();
    if (aba !== "fila" && !pg.some((p) => p.id === aba)) aba = pg[0].id;
    $("abas").innerHTML = [...pg.map((p) => [p.id, p.nome, conta(descend(p.id))]), ["fila", "A classificar", fila.length]]
      .map(([id, nome, n]) => `<button type="button" role="tab" data-aba="${id}" aria-selected="${aba === id}">${esc(nome)} <span class="nl-n">${n}</span></button>`).join("");
    let h;
    if (!regs.size) h = '<p class="nl-vazio">Ainda não há laudos de crânio ou cabeça e pescoço neste aparelho.<br><button type="button" class="nl-bt" data-a="banco">Abrir o Banco de Laudos</button></p>';
    else if (aba === "fila") h = htmlFila();
    else {
      // busca: abre sozinha as primeiras alterações encontradas
      const auto = q ? new Set(descend(aba).filter((id) => entradasDe(id).length).slice(0, 8)) : null;
      h = nos.get(aba).filhos.map((id) => htmlRamo(id, auto)).join("") || '<p class="nl-vazio">Nada encontrado.</p>';
      const esc2 = escondidosLi.filter((x) => x.pagina === aba);
      if (esc2.length && !q) h += tog("esc", `<span class="nl-sut">Escondidos (${esc2.length})</span>`, () => esc2.map((x) => `<div class="nl-fi"><div>${esc(x.nome)}${x.onde ? ` <span class="nl-sut">em ${esc(x.onde)}</span>` : ""}</div><button type="button" class="nl-lk" data-a="reexibir" data-no="${x.id}">Reexibir</button></div>`).join(""), { cls: "nl-par" });
    }
    $("lista").innerHTML = h;
    $("lista").querySelectorAll(".nl-imgs").forEach(carregarImagens);
    $("lista").querySelectorAll(".nl-tema,.nl-no").forEach((t) => { const c = t.querySelector(":scope>.nl-cab"); c.dataset.no = t.dataset.k.slice(2); c.classList.toggle("nl-seg", c.dataset.no === seg); const mb = c.querySelector(":scope>.nl-mais"); if (mb) mb.draggable = true; });
    if (edita) montaInput();
    else if (foco) { $("lista").querySelector(`.nl-cab[data-no="${foco}"]`)?.focus({ preventScroll: true }); foco = null; }
    info();
    scrollTo(0, y);
  }
  const salvaAbertos = () => gravarLocal("app.nlAbertos", [...abertos].filter((k) => /^[tn]:/.test(k)));
  const acha = (ch) => (porAcc.get(ch.slice(0, ch.lastIndexOf(":"))) || []).find((e) => e.chave === ch);

  async function carregarImagens(box) {
    const { acc, h } = box.dataset, r = await db.laudo(acc);
    if (!r || !box.isConnected) return;
    const n = nImgs(r), marc = tem("imgs", h) ? ed.imgs[h].l.filter((i) => i < n) : [], tudo = box.dataset.todas === "1";
    const lista = marc.length && !tudo ? marc : [...Array(n).keys()];
    box.innerHTML = lista.map((i) => `<figure class="nl-fig" data-i="${i}"><div class="nl-esp">imagem ${i + 1}…</div>${n > 1 && h ? `<button type="button" class="nl-mk" data-a="marcar" aria-pressed="${marc.includes(i)}" title="As imagens são do exame inteiro: marque as que mostram esta alteração">É deste achado</button>` : ""}</figure>`).join("")
      + (marc.length && marc.length < n ? `<button type="button" class="nl-lk" data-a="todas">${tudo ? "só as marcadas" : `mostrar todas (${n})`}</button>` : "");
    await Promise.all([...box.querySelectorAll(".nl-fig")].map(async (f) => {
      const i = +f.dataset.i, k = `${acc}_${i}`, esp = f.querySelector(".nl-esp");
      try {
        if (!urls.has(k)) {
          const b = await imagemDe(drive.conectado() ? drive.adaptador : null, r, i);
          if (!vivo()) return;
          if (!b) { esp.textContent = drive.conectado() ? "ainda não enviada pelo PC" : "conecte ao Drive para ver"; return; }
          if (!urls.has(k)) urls.set(k, URL.createObjectURL(b));
        }
        esp.outerHTML = `<img src="${urls.get(k)}" alt="imagem-chave ${i + 1}">`;
      } catch (e) { esp.textContent = e.login ? "conecte ao Drive para ver" : "erro ao baixar"; }
    }));
  }

  // ---------- edições (valem em todos os aparelhos) ----------
  let tempoSalva = null;
  async function salvar() {
    clearTimeout(tempoSalva);
    const g = window.BCBR?.glossario;
    if (!g) return;
    try {
      ed = junta(ed, await g.gravar("edicoes", ed, junta));
      await db.gravarMeta("nl.edicoes", ed);
      await db.gravarMeta("nl.sujo", false);
    } catch { if (vivo()) aviso("Edição guardada só neste aparelho; tento enviar de novo quando você abrir a página."); }
  }
  async function editar(campo, chave, valor) {
    const antes = ed[campo][chave];
    ed[campo][chave] = { ...valor, em: Math.max(Date.now(), (antes?.em || 0) + 1) };
    await db.gravarMeta("nl.edicoes", ed);
    await db.gravarMeta("nl.sujo", true);
    clearTimeout(tempoSalva); tempoSalva = setTimeout(salvar, 2500);
    return () => editar(campo, chave, antes && !antes.apagado ? antes : { apagado: true });
  }
  // decisão nova: refaz só os laudos que têm essa frase ou uma quase igual ("accs" = os mesmos, no desfazer)
  async function refazer(accs) {
    const R = regrasDe();
    for (const acc of accs) { const r = await db.laudo(acc); if (r) porAcc.set(acc, entradasDoLaudo(nos, r, R)); }
    indexar(); pinta(); guardarCache();
  }
  async function decidir(sig, pal, id, texto) {
    const accs = [...porAcc].filter(([, l]) => l.some((e) => e.sig === sig || semelhanca(e.pal, pal) >= 0.8)).map(([acc]) => acc);
    const volta = await editar("decisoes", sig, { id, pal });
    await refazer(accs);
    aviso(texto, async () => { await volta(); await refazer(accs); });
  }
  let tempoAviso = null;
  function aviso(t, desfaz) {
    const el = $("toast");
    if (!el) return;
    el.innerHTML = `<span>${esc(t)}</span>${desfaz ? '<button type="button">Desfazer</button>' : ""}`;
    el.hidden = false;
    if (desfaz) el.querySelector("button").onclick = () => { el.hidden = true; desfaz(); };
    clearTimeout(tempoAviso); tempoAviso = setTimeout(() => { el.hidden = true; }, desfaz ? 8000 : 4000);
  }
  const fechaMenu = () => { $("menu").hidden = true; };
  function abreMenu(bt, itens) {
    const m = $("menu"), r = bt.getBoundingClientRect();
    m.innerHTML = itens.map(([t], i) => `<button type="button" data-i="${i}">${esc(t)}</button>`).join("");
    m.hidden = false;
    m.style.left = `${Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth))}px`;
    m.style.top = `${r.bottom + m.offsetHeight + 8 > innerHeight ? r.top - m.offsetHeight - 4 : r.bottom + 4}px`;
    m.onclick = (ev) => { const i = ev.target.dataset.i; if (i == null) return; fechaMenu(); itens[+i][1](); };
  }
  const cabDlg = (t) => `<h2>${t} <button type="button" class="bl-icone" data-x aria-label="Fechar">×</button></h2>`;
  function escolherLugar(texto, ok, filtro = (n) => n.pai && nos.get(n.pai).pai) {
    const d = $("dlg"), ops = [...nos.values()].filter(filtro).map((n) => ({ id: n.id, c: caminho(nos, n.id).join(" › ") }));
    d.innerHTML = `${cabDlg("Mover para…")}<p class="nl-sut">${esc(texto)}</p><input type="search" placeholder="Buscar no mapa" aria-label="Buscar no mapa"><div class="nl-ops"></div>`;
    const i = d.querySelector("input"), box = d.querySelector(".nl-ops");
    const lista = () => { const p = plano(i.value).split(/[ ,]+/).filter(Boolean); box.innerHTML = ops.filter((o) => p.every((w) => plano(o.c).includes(w))).map((o) => `<button type="button" data-id="${o.id}">${esc(o.c)}</button>`).join("") || '<p class="nl-sut">Nada no mapa com esse nome.</p>'; };
    i.oninput = lista; lista();
    i.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); box.querySelector("button")?.click(); } };
    d.onclick = (ev) => { if (ev.target === d || ev.target.closest("[data-x]")) return d.close(); const b = ev.target.closest("[data-id]"); if (b) { d.close(); ok(b.dataset.id); } };
    d.showModal(); i.focus();
  }
  function pedirNome(titulo, valor, ok) {
    const d = $("dlg");
    d.innerHTML = `${cabDlg(titulo)}<form><input value="${esc(valor)}" maxlength="90" aria-label="Nome" required><button class="nl-bt">Salvar</button></form>`;
    d.onclick = (ev) => { if (ev.target === d || ev.target.closest("[data-x]")) d.close(); };
    d.querySelector("form").onsubmit = (ev) => { ev.preventDefault(); const nome = d.querySelector("input").value.trim(); d.close(); if (nome) ok(nome); };
    d.showModal(); d.querySelector("input").select();
  }
  // ---------- estrutura (modo Editar): tudo passa por mudar(), que grava, refaz o mapa e oferece Desfazer ----------
  async function mudar(lista, texto) {
    const voltas = [];
    for (const [c, k, v] of lista) voltas.push(await editar(c, k, v));
    const refaz = () => { refazMapa(); indexar(); pinta(); };
    refaz();
    ultimoDesfaz = async () => { for (const f of voltas.slice().reverse()) await f(); refaz(); };
    aviso(texto, ultimoDesfaz);
  }
  const abreAte = (id) => { for (let n = nos.get(id); n; n = nos.get(n.pai)) { abertos.add(`t:${n.id}`); abertos.add(`n:${n.id}`); } salvaAbertos(); };
  const sobre = (id, alvo) => { for (let n = nos.get(alvo); n; n = nos.get(n.pai)) if (n.id === id) return true; return false; };
  // põe o nó sob novoPai, antes de "antes" (ou no fim)
  function mover(id, novoPai, antes, texto = "Movido.") {
    const n = nos.get(id), f = nos.get(novoPai).filhos.filter((x) => x !== id), i = antes ? f.indexOf(antes) : -1;
    f.splice(i < 0 ? f.length : i, 0, id);
    abreAte(novoPai); foco = id;
    return mudar([...(novoPai !== n.pai ? [["estrutura", id, { pai: novoPai }]] : []), ["ordem", novoPai, { ids: f }]], texto);
  }
  function andar(id, d) {
    const n = nos.get(id), f = nos.get(n.pai).filhos.slice(), i = f.indexOf(id), j = i + d;
    if (j < 0 || j >= f.length) return;
    [f[i], f[j]] = [f[j], f[i]]; foco = id;
    mudar([["ordem", n.pai, { ids: f }]], d < 0 ? "Subiu." : "Desceu.");
  }
  function recuar(id) {
    const n = nos.get(id), f = nos.get(n.pai).filhos, i = f.indexOf(id);
    if (i > 0) mover(id, f[i - 1], null, "Recuado.");
  }
  function desrecuar(id) {
    const n = nos.get(id), pai = nos.get(n.pai);
    if (!pai?.pai) return;
    const g = nos.get(pai.pai).filhos, k = g[g.indexOf(pai.id) + 1];
    mover(id, pai.pai, k, "Avançado um nível.");
  }
  function esconder(id) { foco = null; edita = null; mudar([["escondidos", id, {}]], `"${nos.get(id).nome}" escondido.`); }
  function novoSubtema(pai) {
    pedirNome("Novo subtema", "", (nome) => {
      const id = `u-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      abreAte(pai);
      mudar([["criados", id, { pai, nome }]], "Subtema criado.");
    });
  }
  function editarModelo(id) {
    const d = $("dlg"), m = modeloDe(id) || {};
    d.innerHTML = `${cabDlg(`Modelo: ${esc(nos.get(id).nome)}`)}<form class="nl-fmodelo"><label>Achado<textarea rows="4" name="a">${esc(m.achado || "")}</textarea></label><label>Conclusão<textarea rows="3" name="c">${esc(m.conclusao || "")}</textarea></label><button class="nl-bt">Salvar</button></form>`;
    d.onclick = (ev) => { if (ev.target === d || ev.target.closest("[data-x]")) d.close(); };
    d.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      const f = d.querySelector("form"), achado = f.a.value.trim(), conclusao = f.c.value.trim();
      d.close(); mudar([["modelos", id, { achado, conclusao }]], "Modelo salvo.");
    };
    d.showModal(); d.querySelector("textarea").focus();
  }
  // clicar e segurar numa fileira (mesmo gesto das páginas das Notas: 280 ms, 6 px) edita o nome ali mesmo
  function abrirEdicao(id) { edita = id; seg = id; pinta(); }
  function montaInput() {
    const id = edita, no = nos.get(id), cab = $("lista").querySelector(`.nl-cab[data-no="${id}"]`), tit = cab?.querySelector(":scope>.nl-tit");
    if (!no || !tit) { edita = null; return; }
    const antes = no.nome;
    tit.innerHTML = `<input class="nl-ed-in" value="${esc(antes)}" maxlength="90" aria-label="Nome (Enter confirma, Esc cancela)">`;
    const i = tit.firstChild;
    const fim = (ok) => { edita = null; const v = i.value.trim(); if (ok && v && v !== antes) mudar([["nomes", id, { nome: v }]], "Nome trocado."); else pinta(); };
    i.onkeydown = (ev) => {
      const k = ev.key;
      if (k === "Enter") { ev.preventDefault(); fim(true); }
      else if (k === "Escape") { ev.preventDefault(); ev.stopPropagation(); fim(false); }
      else if (k === "Tab") { ev.preventDefault(); if (ev.shiftKey) desrecuar(id); else recuar(id); }
      else if (ev.altKey && k === "ArrowUp") { ev.preventDefault(); andar(id, -1); }
      else if (ev.altKey && k === "ArrowDown") { ev.preventDefault(); andar(id, 1); }
      else if ((k === "Delete" || k === "Backspace") && !i.value) { ev.preventDefault(); esconder(id); }
      else if ((ev.ctrlKey || ev.metaKey) && k === "z" && i.value === antes && ultimoDesfaz) { ev.preventDefault(); const f = ultimoDesfaz; ultimoDesfaz = null; edita = null; f(); }
    };
    i.onblur = () => setTimeout(() => { if (edita === id && i.isConnected && document.activeElement !== i) fim(true); }, 0);
    i.focus(); i.select();
  }
  const fora = (id) => (n) => n.id !== id && !sobre(id, n.id);
  function menuEdicao(id, b) {
    const n = nos.get(id), eleito = n.pai;
    if (!eleito) return;
    abreMenu(b, [["Renomear", () => abrirEdicao(id)], ["Novo subtema aqui", () => novoSubtema(id)], ["Editar modelo", () => editarModelo(id)],
      ["Mover para…", () => escolherLugar(n.nome, (para) => mover(id, para), fora(id))],
      ["Subir", () => andar(id, -1)], ["Descer", () => andar(id, 1)], ["Recuar (entra no de cima)", () => recuar(id)], ["Avançar (sai um nível)", () => desrecuar(id)],
      ["Esconder", () => esconder(id)]]);
  }
  async function marca(campo, e, texto) {
    const h = hDe(e), liga = !tem(campo, h), volta = await editar(campo, h, liga ? {} : { apagado: true });
    indexar(); pinta();
    aviso(liga ? texto : "Desfeito.", liga ? async () => { await volta(); indexar(); pinta(); } : null);
  }
  async function verLaudo(acc) {
    const r = await db.laudo(acc), el = $("laudo");
    if (!r || !vivo()) return;
    const par = (p) => p.map(({ t, b, i, u }) => { let x = esc(t).replace(/\n/g, "<br>"); if (b) x = `<b>${x}</b>`; if (i) x = `<i>${x}</i>`; if (u) x = `<u>${x}</u>`; return x; }).join("");
    el.innerHTML = `<header><div><b>${esc(r.titulo || "Laudo")}</b><span class="nl-sut">${esc([r.medico, dataBr(r.data)].filter(Boolean).join(" · "))}</span></div><button type="button" class="nl-ac" data-a="copiar" data-t="${esc(acc)}" title="Copiar o acesso">${esc(acc)}</button><button type="button" class="bl-icone" data-a="fechaLaudo" aria-label="Fechar o laudo">×</button></header><div class="nl-folhao">${(r.pars || []).map((p) => `<p>${par(p)}</p>`).join("")}</div>${nImgs(r) ? `<div class="nl-imgs nl-imgs-laudo" data-acc="${esc(acc)}"></div>` : ""}`;
    el.hidden = false; el.scrollTop = 0;
    el.querySelectorAll(".nl-imgs").forEach(carregarImagens);
  }
  // o lote leva o banco inteiro da página (o script do repo privado pula o que a IA já leu)
  async function prepararLote() {
    const g = window.BCBR?.glossario, diz = (h) => { const el = $("lote"); if (el) el.innerHTML = h; };
    if (!g) return diz("Sem ligação com o GitHub neste aparelho.");
    diz("Preparando os laudos…");
    try {
      const laudos = new Map();
      for (const acc of regs.keys()) { const x = laudoParaIA(await db.laudo(acc)); if (x) laudos.set(x.h, x); }
      const faltam = [...laudos.keys()].filter((h) => !ia.laudos?.[h]).length;
      if (!faltam) return diz("A IA já leu todos os laudos com alteração.");
      diz("Enviando…");
      await g.gravar("mapa", [...nos.values()].map((n) => [n.id, n.pai, n.nome]));
      await g.gravar("lote", { v: 2, em: new Date().toISOString(), laudos: [...laudos.values()] });
      diz(`Pronto: ${plural(faltam, "laudo novo", "laudos novos")} para a IA ler. No Claude Code, peça: <b>classifica o glossário</b>`);
    } catch (e) { diz(`Não consegui enviar: ${esc(e.message)}`); }
  }

  // ---------- eventos ----------
  const ACOES = {
    copiar: async (d) => { try { await navigator.clipboard.writeText(d.t); aviso("Copiado."); } catch { aviso("O navegador não deixou copiar."); } },
    laudo: (d) => verLaudo(d.acc),
    fechaLaudo: () => { $("laudo").hidden = true; },
    banco: () => host.abrirBanco?.(),
    lote: prepararLote,
    jeitos: (d) => { const k = `j:${d.no}`; if (abertos.has(k)) abertos.delete(k); else { abertos.add(k); abertos.add(`n:${d.no}`); } pinta(); },
    menuNo: (d, b) => menuEdicao(d.no, b),
    reexibir: (d) => mudar([["escondidos", d.no, { apagado: true }]], "Reexibido."),
    mover: (d) => { const x = fila.find((f) => f.sig === d.sig); if (x) escolherLugar(x.t, (id) => decidir(x.sig, x.pal, id, `Movido para ${nos.get(id).nome}.`)); },
    ignorar: (d) => { const x = fila.find((f) => f.sig === d.sig); if (x) decidir(x.sig, x.pal, "", "Não entra mais no glossário."); },
    menu: (d, b) => {
      const e = acha(d.ch);
      if (e) abreMenu(b, [["Mover para…", () => escolherLugar(e.texto || e.achados, (id) => decidir(e.sig, e.pal, id, `Movido para ${nos.get(id).nome}.`))],
        [e.fixo ? "Soltar do topo" : "Fixar como melhor exemplo", () => marca("fixos", e, "Fixado no topo.")],
        ["Ocultar este exemplo", () => marca("ocultos", e, "Exemplo oculto.")],
        ["Não é alteração", () => decidir(e.sig, e.pal, "", "Não entra mais no glossário.")]]);
    },
    todas: (d, b) => { const box = b.closest(".nl-imgs"); box.dataset.todas = box.dataset.todas === "1" ? "" : "1"; carregarImagens(box); },
    marcar: async (d, b) => {
      const box = b.closest(".nl-imgs"), i = +b.closest(".nl-fig").dataset.i, h = box.dataset.h, l = new Set(tem("imgs", h) ? ed.imgs[h].l : []);
      if (l.has(i)) l.delete(i); else l.add(i);
      await editar("imgs", h, l.size ? { l: [...l].sort((x, y) => x - y) } : { apagado: true });
      box.dataset.todas = "1"; carregarImagens(box);
    },
  };
  // clicar fora do laudo aberto só fecha (não abre nem fecha toggle por baixo); outro "ver laudo" troca de laudo
  ouvir(document, "click", (ev) => {
    const el = $("laudo");
    if (!el || el.hidden || ev.target.closest("#nl_laudo,#bl_visor,#nl_toast,[data-a=laudo]")) return;
    el.hidden = true;
    if (raiz.contains(ev.target)) ev.stopPropagation();
  }, { capture: true });
  ouvir(raiz, "click", (ev) => {
    if (!$("menu").hidden && !ev.target.closest("#nl_menu")) fechaMenu();
    if (ev.target.closest("#nl_menu,#nl_dlg,#bl_visor,#nl_toast,.nl-ed-in")) return;
    const img = ev.target.closest(".nl-fig img");
    if (img) { const l = [...img.closest(".nl-imgs").querySelectorAll("img")]; return abrirVisor(l.map((x) => x.src), l.indexOf(img)); }
    const ab = ev.target.closest("[data-aba]");
    if (ab) { aba = ab.dataset.aba; gravarLocal("app.nlAba", aba); pinta(); return scrollTo(0, 0); }
    const b = ev.target.closest("[data-a]");
    if (b) return void ACOES[b.dataset.a]?.(b.dataset, b);
    const t = ev.target.closest(".nl-cab")?.parentElement;
    if (!t?.dataset.k || (String(getSelection()) && !ev.target.closest(".nl-seta"))) return;
    const k = t.dataset.k, seta = t.querySelector(".nl-seta"), abre = seta.getAttribute("aria-expanded") !== "true", c = t.querySelector(":scope>.nl-c");
    if (t.dataset.h) { manual[t.dataset.h] = abre; gravarLocal("app.nlManual", manual); }      // achado: guarda também o fechado à mão
    else { if (abre) abertos.add(k); else abertos.delete(k); salvaAbertos(); }
    // já montado (ou fechando): só mostra/esconde; senão monta de novo com o ramo aberto, sem a tela pular
    if (!abre || c.innerHTML) { seta.setAttribute("aria-expanded", abre); c.hidden = !abre; return; }
    if (q && /^n:/.test(k)) { c.innerHTML = htmlNo(k.slice(2)); seta.setAttribute("aria-expanded", true); c.hidden = false; c.querySelectorAll(".nl-imgs").forEach(carregarImagens); return; }
    const y = t.getBoundingClientRect().top; pinta();
    const novo = [...raiz.querySelectorAll(".nl-t")].find((x) => x.dataset.k === k);
    if (novo) scrollBy(0, novo.getBoundingClientRect().top - y);
  });
  let tempoQ = null;
  ouvir($("q"), "input", (ev) => { clearTimeout(tempoQ); tempoQ = setTimeout(() => { const v = ev.target.value.trim(); q = v.length > 1 ? v : ""; pinta(); }, 250); });
  ouvir(document, "keydown", (ev) => {
    if (ev.key !== "Escape" || visorAberto() || $("dlg")?.open) return;
    if (!$("menu").hidden) fechaMenu(); else if (!$("laudo").hidden) $("laudo").hidden = true;
  });
  // clique e segure (mouse e toque): fileira de tema/alteração edita o nome; o modelo abre para edição
  const HOLD_MS = 280, MOVE_PX = 6;
  const paraHold = (ev) => ev.target.closest?.(".nl-tema>.nl-cab,.nl-no>.nl-cab,.nl-modelo[data-no]");
  const paraTimer = () => { if (hold?.t) { clearTimeout(hold.t); hold.t = 0; } };
  ouvir(raiz, "pointerdown", (ev) => {
    paraTimer(); hold = null;
    const el = paraHold(ev);
    if (!el || (ev.button || 0) > 0 || ev.target.closest("button,input,textarea,a") || (edita && el.querySelector?.(".nl-ed-in"))) return;
    const id = el.dataset.no || el.closest("[data-k]")?.dataset.k.slice(2);
    if (!id || !nos.get(id)?.pai) return;
    const h = hold = { x: ev.clientX, y: ev.clientY, seg: false, t: 0 };
    h.t = setTimeout(() => { h.t = 0; h.seg = true; if (el.classList.contains("nl-modelo")) editarModelo(id); else abrirEdicao(id); }, HOLD_MS);
  });
  ouvir(raiz, "pointermove", (ev) => { if (hold?.t && Math.hypot(ev.clientX - hold.x, ev.clientY - hold.y) > MOVE_PX) paraTimer(); });
  ouvir(raiz, "pointerup", paraTimer);
  ouvir(document, "pointerdown", () => { paraTimer(); hold = null; }, { capture: true });   // todo clique de verdade começa por um pointerdown: o "segurou" velho não engole o próximo clique
  ouvir(raiz, "pointercancel", () => { paraTimer(); hold = null; });
  ouvir(raiz, "contextmenu", (ev) => { if (hold && (hold.t || hold.seg)) ev.preventDefault(); });
  // depois de segurar, o clique que vem junto não abre nem fecha o toggle
  ouvir(raiz, "click", (ev) => { const h = hold; hold = null; if (h?.seg) { ev.stopPropagation(); ev.preventDefault(); } }, { capture: true });
  ouvir(document, "keydown", (ev) => { if (ultimoDesfaz && (ev.ctrlKey || ev.metaKey) && ev.key === "z" && !ev.target.closest?.("input,textarea,[contenteditable]")) { ev.preventDefault(); const f = ultimoDesfaz; ultimoDesfaz = null; f(); } });
  let arrasta = null;
  const alvoDe = (ev) => ev.target.closest?.(".nl-cab[data-no]");
  const zona = (ev, c) => { const r = c.getBoundingClientRect(), y = (ev.clientY - r.top) / (r.height || 1); return y < 0.28 ? "antes" : y > 0.72 ? "depois" : "dentro"; };
  const limpaAlvo = () => raiz.querySelectorAll(".nl-alvo").forEach((x) => x.classList.remove("nl-alvo", "nl-antes", "nl-depois", "nl-dentro"));
  ouvir(raiz, "dragstart", (ev) => { const c = ev.target.closest?.(".nl-mais[data-a=menuNo]"); if (!c || !nos.get(c.dataset.no)?.pai) return ev.preventDefault(); arrasta = c.dataset.no; ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", ""); });
  ouvir(raiz, "dragover", (ev) => {
    const c = alvoDe(ev);
    if (!arrasta || !c || c.dataset.no === arrasta || sobre(arrasta, c.dataset.no)) return;
    ev.preventDefault(); limpaAlvo(); c.classList.add("nl-alvo", `nl-${zona(ev, c)}`);
  });
  ouvir(raiz, "dragend", () => { arrasta = null; limpaAlvo(); });
  ouvir(raiz, "drop", (ev) => {
    const c = alvoDe(ev), id = arrasta;
    arrasta = null; limpaAlvo();
    if (!id || !c || c.dataset.no === id || sobre(id, c.dataset.no)) return;
    ev.preventDefault();
    const alvo = nos.get(c.dataset.no), z = zona(ev, c);
    if (z === "dentro" || !alvo.pai) return mover(id, alvo.id);
    const irm = nos.get(alvo.pai).filhos, prox = irm[irm.indexOf(alvo.id) + 1];
    mover(id, alvo.pai, z === "antes" ? alvo.id : prox === id ? irm[irm.indexOf(id) + 1] : prox);
  });
  ouvir(window, "scroll", () => { if (!$("menu").hidden) fechaMenu(); }, { passive: true });

  // ---------- dados novos ----------
  let sincronizando = false;
  async function sincronizarDrive() {
    if (sincronizando || !vivo()) return;
    sincronizando = true;
    try {
      if (drive.configurado() && (!drive.conectado() || !drive.servidorConhecido())) await drive.renovarServidor();
      let novos = 0;
      if (await procurarExtensao()) novos += (await comExtensao(undefined, () => {})).trazidos || 0;
      if (drive.conectado()) novos += (await sincronizar(drive.adaptador, () => {})).recebidos || 0;
      if (novos && vivo()) { await carregar(); pinta(); }
    } catch (e) { if (!e.login && vivo()) info("sem sincronizar agora"); } finally { sincronizando = false; }
  }
  async function trazerEdicoes() {
    const g = window.BCBR?.glossario;
    if (!g) return;
    try {
      const [a, b] = await Promise.all([g.ler("ia"), g.ler("edicoes")]);
      if (!vivo()) return;
      const antes = versao() + JSON.stringify(ed);
      if (a && a.em !== ia.em) { ia = a; await db.gravarMeta("nl.ia", ia); }
      ed = junta(ed, b);
      await db.gravarMeta("nl.edicoes", ed);
      if (versao() + JSON.stringify(ed) !== antes) { refazMapa(); await carregar(); pinta(); }
      if (await db.lerMeta("nl.sujo", false)) salvar();
    } catch {}                             // sem internet: segue com a cópia do aparelho
  }
  aoChegarNovos(() => { sincronizarDrive(); });
  ouvir(document, "pointerdown", () => { if (drive.podeRenovar()) drive.renovarNoClique().then((ok) => { if (ok) sincronizarDrive(); }); });
  await carregar();
  if (!vivo()) return;
  pinta();
  await trazerEdicoes();
  sincronizarDrive();
}
