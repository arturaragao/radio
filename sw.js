// Service worker do Banco CBR: guarda o app para abrir sem internet e serve as imagens (./img/<arquivo>)
// lendo do repositório privado com a chave do aparelho. Imagem vista uma vez fica no aparelho.
const VERSAO = "bcbr-2.18.3";
const APP = ["./", "./index.html", "./shim.js", "./app.js", "./medidor.js", "./vendor/tiptap.js", "./vendor/kit-ui/kit-ui.css", "./vendor/kit-ui/kit-ui.js", "./manifest.webmanifest", "./icon.svg", "./icon-192.png", "./icon-512.png", "./icon-mask.png", "./apple-touch-icon.png",
  "./laudos/config.js", "./laudos/laudos-app.js", "./laudos/notas-laudos.js", "./laudos/ui/visor.js",
  "./laudos/lib/aprendizado.js", "./laudos/lib/areas.js", "./laudos/lib/aproximada.js", "./laudos/lib/classificacoes.js", "./laudos/lib/db.js",
  "./laudos/lib/destaque.js", "./laudos/lib/drive.js", "./laudos/lib/filtros.js", "./laudos/lib/glossario.js", "./laudos/lib/glossario-mapa.js", "./laudos/lib/atlas-mapa.js", "./laudos/lib/indice.js",
  "./laudos/lib/laudo2notion.js", "./laudos/lib/nomes.js", "./laudos/lib/nuvem.js", "./laudos/lib/ponte.js", "./laudos/lib/chegadas.js",
  "./laudos/lib/prefs.js", "./laudos/lib/regras.js", "./laudos/lib/secoes.js", "./atlas/atlas-app.js"];
const REPO = "arturaragao/banco-cbr-app";
let pausaAte = 0;
const encPath = (nome) => String(nome || "").replace(/^\/+/, "").split("/").filter(Boolean).map(encodeURIComponent).join("/");
function esperaLimite(r) {
  const ra = r.headers?.get?.("retry-after");
  if (ra) {
    const seg = Number(ra); if (Number.isFinite(seg) && seg > 0) return seg * 1000;
    const dt = Date.parse(ra); if (Number.isFinite(dt) && dt > Date.now()) return dt - Date.now();
  }
  const rst = Number(r.headers?.get?.("x-ratelimit-reset") || 0);
  if (Number.isFinite(rst) && rst > 0) { const ms = rst * 1000 - Date.now() + 1000; if (ms > 0) return ms; }
  return 60000;
}
self.addEventListener("install", (e) => { e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(APP.map((u) => new Request(u, { cache: "reload" })))).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => (k.startsWith("bcbr-v") || /^bcbr-\d/.test(k)) && k !== VERSAO).map((k) => caches.delete(k))))); self.clients.claim(); });
async function token() { const c = await caches.open("bcbr-cfg"); const r = await c.match("./__token"); return r ? r.text() : ""; }
async function authProxy() { try { const c = await caches.open("bcbr-cfg"); const r = await c.match("./__auth"); return r ? r.json() : null; } catch (e) { return null; } }
// 1.79 (cota do GitHub): imagem fora da API REST. Cache-first permanente com UMA chave canônica (NFC, sem query); ausente: (a) servidor local do PC
// (scripts/servidor_local.py, 127.0.0.1:8765, detectado em 300 ms), (b) raw.githubusercontent.com com a chave, (c) API contents só como último recurso, com orçamento por hora.
const PORTA_LOCAL = 8765, ORCAMENTO_API_HORA = 1200;   // 2.13.0: páginas com muitas imagens (a pré-carga baixa todas de uma vez, uma única vez)
let localAte = 0, localOk = false, localProm = null, rawBloqueadoAte = 0, apiUsos = [];
const imgEmVoo = new Map();
async function servidorLocal() {
  if (Date.now() < localAte) return localOk;
  if (localProm) return localProm;
  localProm = (async () => {
    try { const r = await fetch(`http://127.0.0.1:${PORTA_LOCAL}/saude`, { cache: "no-store", signal: AbortSignal.timeout(150) }); localOk = r.ok; } catch (e) { localOk = false; }
    localAte = Date.now() + 600000;
    localProm = null;
    return localOk;
  })();
  return localProm;
}
function orcamentoApi() { const h = Date.now() - 3600000; apiUsos = apiUsos.filter((t) => t > h); return apiUsos.length < ORCAMENTO_API_HORA; }
const chaveImg = (nome) => "./img/" + encPath(String(nome || "").normalize("NFC"));
async function buscaImagem(nome, tk, auth) {
  const nomes = [...new Set([nome.normalize("NFC"), nome, nome.normalize("NFD")])];
  if (await servidorLocal()) {
    for (const nm of nomes) {
      try { const r = await fetch(`http://127.0.0.1:${PORTA_LOCAL}/imagens/${encPath(nm)}`, { cache: "no-store" }); if (r.ok) return r; } catch (e) { break; }
    }
  }
  if (auth?.url && auth?.session && !tk && Date.now() >= rawBloqueadoAte) {
    for (const nm of nomes) {
      let r;
      try { r = await fetch(`${auth.url}/gh-raw/radio/imagens/${encPath(nm)}`, { headers: { Authorization: "Bearer " + auth.session }, signal: AbortSignal.timeout(15000) }); }
      catch (e) { rawBloqueadoAte = Date.now() + 600000; break; }
      if (r.ok) return r;
      if (r.status === 429 || r.status === 403) { pausaAte = Math.max(pausaAte, Date.now() + esperaLimite(r)); return r; }
      if (r.status !== 404) break;
    }
  }
  if (!tk && !(auth?.url && auth?.session)) return new Response("", { status: 401 });
  if (!orcamentoApi()) return new Response("", { status: 429 });
  let r = null;
  for (const nm of nomes) {
    apiUsos.push(Date.now());
    if (auth?.url && auth?.session && !tk) {
      r = await fetch(`${auth.url}/gh/radio/contents/imagens/${encPath(nm)}`, { headers: { Authorization: "Bearer " + auth.session, Accept: "application/vnd.github.raw" }, signal: AbortSignal.timeout(15000) }).catch(() => new Response("", { status: 504 }));
    } else {
      r = await fetch(`https://api.github.com/repos/${REPO}/contents/imagens/${encPath(nm)}`, { headers: { Authorization: "Bearer " + tk, Accept: "application/vnd.github.raw" }, signal: AbortSignal.timeout(15000) }).catch(() => new Response("", { status: 504 }));
    }
    if (r.status === 403 || r.status === 429) {
      if (r.status === 429 || r.headers?.get?.("x-ratelimit-remaining") === "0" || r.headers?.get?.("retry-after")) pausaAte = Math.max(pausaAte, Date.now() + esperaLimite(r));
      return r;
    }
    if (r.status !== 404) break;
  }
  return r;
}
async function imagem(req, nome) {
  const cache = await caches.open("bcbr-img"), chave = chaveImg(nome);
  const ext = nome.split(".").pop().toLowerCase();
  const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", avif: "image/avif" };
  let hit = await cache.match(chave);
  if (!hit) { hit = await cache.match(req); if (hit && hit.ok) cache.put(chave, hit.clone()).catch(() => {}); }   // cópia antiga com outra chave: migra uma vez
  if (hit && hit.ok) {
    const esperado = MIME[ext], ct = (hit.headers?.get?.("content-type") || "").toLowerCase();
    if (esperado && !ct.startsWith(esperado)) {
      const b0 = await hit.blob();
      if (b0.size && !/text\/html|application\/json/i.test(b0.type || "")) {
        const resp = new Response(b0, { headers: { "Content-Type": esperado } });
        cache.put(chave, resp.clone()).catch(() => {});
        return resp;
      }
    } else {
      return hit;
    }
  }
  if (pausaAte > Date.now()) return new Response("", { status: 429 });
  if (imgEmVoo.has(chave)) return (await imgEmVoo.get(chave)).clone();
  const prom = (async () => {
    const [tk, auth] = await Promise.all([token(), authProxy()]);
    const r = await buscaImagem(nome, tk, auth);
    if (!r || !r.ok) return new Response("", { status: r ? r.status : 404 });
    pausaAte = 0;
    const b = await r.blob();
    if (!b.size || /text\/html|application\/json/i.test(b.type || "")) return new Response("", { status: 404 });
    const tipo = MIME[ext] || b.type || "image/jpeg";
    const resp = new Response(b, { headers: { "Content-Type": tipo } });
    cache.put(chave, resp.clone()); return resp;
  })();
  imgEmVoo.set(chave, prom);
  try { return (await prom).clone(); } finally { imgEmVoo.delete(chave); }
}
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  const m = u.pathname.match(/\/img\/(.+)$/);
  if (m) {
    let nm = m[1]; try { nm = decodeURIComponent(nm); } catch (e2) {}
    return e.respondWith(imagem(e.request, nm));
  }
  if (e.request.method !== "GET") return;
  if (u.pathname.endsWith("/versao.txt")) return;   // sempre da rede (confere versão nova)
  // app: abre na hora com a cópia do aparelho e baixa a versão nova por trás (pedido do Artur, 23/10/2026: abrir rápido no celular).
  // Se a página mudou, avisa o app ("Versão nova do app pronta · Atualizar"). Sem cópia: rede (e cópia se o GitHub falhar).
  e.respondWith((async () => {
    const vReq = u.searchParams.get("v"), vIgual = !vReq || VERSAO === "bcbr-" + vReq;
    const cache = await caches.open(VERSAO), hit = await cache.match(e.request) || (vIgual ? await cache.match(e.request, { ignoreSearch: true }) : null) || (e.request.mode === "navigate" ? await cache.match("./index.html", { ignoreSearch: true }) : null);   // ./?pagina=<id> e ?v= (mesma versão) abrem com a cópia do app
    const rede = fetch(e.request.url, { cache: "no-cache", ...(hit || !AbortSignal.timeout ? {} : { signal: AbortSignal.timeout(10000) }) }).then(async (r) => {
      if (r.ok) {
        const pagina = e.request.mode === "navigate";
        if (pagina && hit) {
          const [a, b] = await Promise.all([hit.clone().text(), r.clone().text()]);
          await cache.put(e.request, r.clone());
          if (a !== b) (await self.clients.matchAll()).forEach((c) => c.postMessage("bcbr-nova"));
        } else await cache.put(e.request, r.clone());
      }
      return r;
    });
    if (hit) { e.waitUntil(rede.catch(() => {})); return hit; }
    return rede.then((r) => r.ok ? r : caches.match(e.request, { ignoreSearch: true }).then((c) => c || r))
      .catch(() => caches.match(e.request, { ignoreSearch: true }));
  })());
});
