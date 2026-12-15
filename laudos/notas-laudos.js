// Notas Laudos: glossário das alterações gerado do Banco de Laudos (mesmo IndexedDB e Drive), no formato das Notas.
// Sem IA no uso: o lugar de cada alteração sai de lib/glossario.js; a IA só entra pelo lote que ele pedir (repo privado, glossario/).
// Nunca gravar nº de acesso no repo: edições usam hash da entrada ou a assinatura da frase.
import CONFIG from "./config.js";
import * as db from "./lib/db.js";
import { sincronizar, imagemDe } from "./lib/nuvem.js";
import * as drive from "./lib/drive.js?v=2.7.0";
import { comExtensao, procurarExtensao, aoChegarNovos } from "./lib/ponte.js";
import { MAPA } from "./lib/glossario-mapa.js";
import { lerMapa, caminho, entradasDoLaudo, laudoEntra, agrupar, jeitos, filaDe, laudoParaIA, unidades, semelhanca, plano, hash, juntarEdicoes } from "./lib/glossario.js";
import { initVisor, abrirVisor, visorAberto } from "./ui/visor.js";

const MOTOR = "4";                         // subir quando as regras de lib/glossario.js mudarem o resultado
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
  <div class="nl-topo"><div class="nl-abas" role="tablist" id="nl_abas"></div><span class="nl-modo" role="group" aria-label="Como mostrar"><button type="button" data-a="modo" data-modo="lista">Lista</button><button type="button" data-a="modo" data-modo="colunas">Colunas</button></span><input type="search" id="nl_q" placeholder="Buscar alteração, achado ou conclusão" aria-label="Buscar nas Notas Laudos"></div>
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
  let ed = juntarEdicoes(await db.lerMeta("nl.edicoes", null), null);
  let lidosIA = 0, nos, regs = new Map(), porAcc = new Map(), porNo = new Map(), fila = [], foraN = 0;
  let aba = lerLocal("app.nlAba", "cr"), q = "", carregado = false;
  const abertos = new Set(lerLocal("app.nlAbertos", []));
  const manual = lerLocal("app.nlManual", {});            // hash da entrada -> true/false: escolha dele no toggle do achado (vence o padrão)
  let modo = lerLocal("app.nlModo", "lista") === "colunas" ? "colunas" : "lista", colT = null, colN = null;
  const vivas = (c) => Object.entries(ed[c]).filter(([, v]) => !v.apagado);
  const tem = (c, k) => !!ed[c][k] && !ed[c][k].apagado;
  const hDe = (e) => hash(e.chave);
  const refazMapa = () => { nos = lerMapa(MAPA, { extras: ia.extras || [], termosMais: ia.termos || {}, nomes: Object.fromEntries(vivas("nomes").map(([id, v]) => [id, v.nome])) }); };
  // edição dele vence a da IA
  const regrasDe = () => {
    const j = { ...(ia.decisoes || {}) };
    for (const [k, v] of vivas("decisoes")) j[k] = v;
    const regra = (o) => ({ decisoes: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.id])), parecidas: Object.values(o).filter((v) => v.pal?.length) });
    return { ...regra(j), laudos: ia.laudos || {}, dele: regra(Object.fromEntries(vivas("decisoes"))) };
  };
  const versao = () => `${MOTOR}:${hash(MAPA)}:${ia.em || ""}:${hash(JSON.stringify(vivas("decisoes").map(([k, v]) => [k, v.id]).sort()))}`;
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
    const l = entradasDe(id), m = ia.modelos?.[id];
    if (abertos.has(`j:${id}`)) {
      return `<div class="nl-jeitos">${jeitos(l, regs).map((x) => `<section><h4>${esc(x.medico)}</h4>${x.exemplos.map((e) => `<div class="nl-jeito">${e.achados ? `<p>${linhas(e.achados)}</p>` : ""}${e.texto ? `<p class="nl-jc">${linhas(e.texto)}</p>` : ""}${copiar(e.achados, e.texto)} <button type="button" class="nl-lk" data-a="laudo" data-acc="${esc(e.acc)}">ver laudo</button></div>`).join("")}</section>`).join("")}</div>`;
    }
    const modelo = m && !q ? `<div class="nl-modelo"><b>Modelo</b>${m.achado ? `<p>${esc(m.achado)}</p>` : ""}${m.conclusao ? `<p class="nl-jc">${esc(m.conclusao)}</p>` : ""}${copiar(m.achado, m.conclusao)}</div>` : "";
    const g = agrupar(l, regs);
    const mais = g.escondidos.length ? tog(`m:${id}`, `<span class="nl-sut">Ver mais ${plural(g.escondidos.length, "exemplo", "exemplos")}</span>`, () => g.escondidos.map((x) => htmlExemplo(id, x)).join(""), { cls: "nl-par" }) : "";
    return modelo + g.principais.map((x) => htmlExemplo(id, x)).join("") + mais;
  }
  const descend = (id) => nos.get(id).filhos.flatMap((f) => [f, ...descend(f)]);
  const conta = (ids) => new Set(ids.flatMap(entradasDe).map((e) => e.chave)).size;
  function htmlRamo(id, auto) {
    const no = nos.get(id), l = entradasDe(id), filhos = no.filhos.map((f) => htmlRamo(f, auto)).filter(Boolean);
    if (!l.length && !filhos.length) return "";
    const tema = !l.length, k = (tema ? "t:" : "n:") + id;
    const extra = tema ? "" : `<button type="button" class="nl-lk nl-bj" data-a="jeitos" data-no="${id}" aria-pressed="${abertos.has(`j:${id}`)}">Jeitos de descrever</button><button type="button" class="nl-mais" data-a="menuNo" data-no="${id}" aria-label="Opções da alteração" title="Opções">⋯</button>`;
    return tog(k, `<b>${esc(no.nome)}</b> <span class="nl-n">${conta([id, ...descend(id)])}</span>`, () => (l.length ? htmlNo(id) : "") + filhos.join(""),
      { cls: tema ? "nl-tema" : "nl-no", extra, abre: auto ? tema || auto.has(id) : abertos.has(k) });
  }
  const paginas = () => [...nos.values()].filter((n) => !n.pai);

  const itemCol = (a, id, sel) => `<button type="button" class="nl-ci" data-a="${a}" data-id="${id}" aria-pressed="${sel}"><span>${esc(nos.get(id).nome)}</span><span class="nl-n">${conta([id, ...descend(id)])}</span><span class="nl-chev" aria-hidden="true">›</span></button>`;
  const comEntradas = (ids) => ids.filter((id) => conta([id, ...descend(id)]));
  // modo Colunas (estilo Finder): tema › subtema/alteração › exemplos; só a coluna aberta é montada
  function htmlColunas() {
    const temas = comEntradas(nos.get(aba).filhos);
    if (!temas.length) return '<p class="nl-vazio">Nada encontrado.</p>';
    if (!temas.includes(colT)) { colT = null; colN = null; }
    const sub = colT ? comEntradas(nos.get(colT).filhos) : [];
    if (!sub.includes(colN)) colN = null;
    const alvo = colN || (colT && !sub.length ? colT : null), etapa = alvo ? 3 : colT ? 2 : 1;
    const volta = '<button type="button" class="nl-lk nl-volta" data-a="colVolta">‹ Voltar</button>';
    let c3 = '<p class="nl-sut nl-dica">Escolha uma alteração.</p>';
    if (alvo) {
      const l = entradasDe(alvo), no = nos.get(alvo);
      const extra = l.length ? `<button type="button" class="nl-lk nl-bj" data-a="jeitos" data-no="${alvo}" aria-pressed="${abertos.has(`j:${alvo}`)}">Jeitos de descrever</button><button type="button" class="nl-mais" data-a="menuNo" data-no="${alvo}" aria-label="Opções da alteração" title="Opções">⋯</button>` : "";
      c3 = `<div class="nl-col-cab">${volta}<b>${esc(no.nome)}</b>${extra}</div>${l.length ? htmlNo(alvo) : ""}${comEntradas(no.filhos).map((f) => htmlRamo(f, null)).join("")}`;
    }
    return `<div class="nl-cols" data-etapa="${etapa}"><div class="nl-col nl-col1">${temas.map((id) => itemCol("colTema", id, id === colT)).join("")}</div>
      <div class="nl-col nl-col2">${colT ? `<div class="nl-col-cab">${volta}<b>${esc(nos.get(colT).nome)}</b></div>${sub.map((id) => itemCol("colNo", id, id === colN)).join("")}` : '<p class="nl-sut nl-dica">Escolha um tema.</p>'}</div>
      <div class="nl-col nl-col3">${c3}</div></div>`;
  }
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
    raiz.querySelectorAll("[data-a=modo]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.modo === modo)));
    $("abas").innerHTML = [...pg.map((p) => [p.id, p.nome, conta(descend(p.id))]), ["fila", "A classificar", fila.length]]
      .map(([id, nome, n]) => `<button type="button" role="tab" data-aba="${id}" aria-selected="${aba === id}">${esc(nome)} <span class="nl-n">${n}</span></button>`).join("");
    let h;
    if (!regs.size) h = '<p class="nl-vazio">Ainda não há laudos de crânio ou cabeça e pescoço neste aparelho.<br><button type="button" class="nl-bt" data-a="banco">Abrir o Banco de Laudos</button></p>';
    else if (aba === "fila") h = htmlFila();
    else if (modo === "colunas") h = htmlColunas();
    else {
      // busca: abre sozinha as primeiras alterações encontradas
      const auto = q ? new Set(descend(aba).filter((id) => entradasDe(id).length).slice(0, 8)) : null;
      h = nos.get(aba).filhos.map((id) => htmlRamo(id, auto)).join("") || '<p class="nl-vazio">Nada encontrado.</p>';
    }
    $("lista").innerHTML = h;
    $("lista").querySelectorAll(".nl-imgs").forEach(carregarImagens);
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
      ed = juntarEdicoes(ed, await g.gravar("edicoes", ed, juntarEdicoes));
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
  function escolherLugar(texto, ok) {
    const d = $("dlg"), ops = [...nos.values()].filter((n) => n.pai && nos.get(n.pai).pai).map((n) => ({ id: n.id, c: caminho(nos, n.id).join(" › ") }));
    d.innerHTML = `${cabDlg("Mover para…")}<p class="nl-sut">${esc(texto)}</p><input type="search" placeholder="Buscar no mapa" aria-label="Buscar no mapa"><div class="nl-ops"></div>`;
    const i = d.querySelector("input"), box = d.querySelector(".nl-ops");
    const lista = () => { const p = plano(i.value).split(/[ ,]+/).filter(Boolean); box.innerHTML = ops.filter((o) => p.every((w) => plano(o.c).includes(w))).map((o) => `<button type="button" data-id="${o.id}">${esc(o.c)}</button>`).join("") || '<p class="nl-sut">Nada no mapa com esse nome.</p>'; };
    i.oninput = lista; lista();
    i.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); box.querySelector("button")?.click(); } };
    d.onclick = (ev) => { if (ev.target === d || ev.target.closest("[data-x]")) return d.close(); const b = ev.target.closest("[data-id]"); if (b) { d.close(); ok(b.dataset.id); } };
    d.showModal(); i.focus();
  }
  function renomear(id) {
    const d = $("dlg"), no = nos.get(id);
    d.innerHTML = `${cabDlg("Renomear")}<form><input value="${esc(no.nome)}" maxlength="90" aria-label="Nome da alteração" required><button class="nl-bt">Salvar</button></form>`;
    d.onclick = (ev) => { if (ev.target === d || ev.target.closest("[data-x]")) d.close(); };
    d.querySelector("form").onsubmit = async (ev) => {
      ev.preventDefault();
      const nome = d.querySelector("input").value.trim();
      d.close();
      if (!nome || nome === no.nome) return;
      const volta = await editar("nomes", id, { nome });
      refazMapa(); pinta();
      aviso("Nome trocado.", async () => { await volta(); refazMapa(); pinta(); });
    };
    d.showModal(); d.querySelector("input").select();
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
    modo: (d) => { modo = d.modo === "colunas" ? "colunas" : "lista"; gravarLocal("app.nlModo", modo); pinta(); },
    colTema: (d) => { colT = d.id; colN = null; pinta(); scrollTo(0, 0); },
    colNo: (d) => { colN = d.id; pinta(); scrollTo(0, 0); },
    colVolta: () => { if (colN) colN = null; else colT = null; pinta(); },
    jeitos: (d) => { const k = `j:${d.no}`; if (abertos.has(k)) abertos.delete(k); else { abertos.add(k); abertos.add(`n:${d.no}`); } pinta(); },
    menuNo: (d, b) => abreMenu(b, [["Renomear", () => renomear(d.no)]]),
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
    if (ev.target.closest("#nl_menu,#nl_dlg,#bl_visor,#nl_toast")) return;
    const img = ev.target.closest(".nl-fig img");
    if (img) { const l = [...img.closest(".nl-imgs").querySelectorAll("img")]; return abrirVisor(l.map((x) => x.src), l.indexOf(img)); }
    const ab = ev.target.closest("[data-aba]");
    if (ab) { aba = ab.dataset.aba; colT = colN = null; gravarLocal("app.nlAba", aba); pinta(); return scrollTo(0, 0); }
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
      ed = juntarEdicoes(ed, b);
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
