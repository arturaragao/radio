/* Medidor de abertura (28/12/2026). Mede no próprio aparelho quanto o app leva para abrir e quanto baixa,
   sem enviar nada para fora: guarda as últimas 30 aberturas no localStorage deste site.
   Ver: abrir o app com ?medir no endereço (mostra a tabela, medianas e botão Copiar).
   Configuração no <script>: data-app="nome", data-pronto="seletor CSS" e, opcional, data-texto="texto que indica pronto". */
(() => {
  "use strict";
  const eu = document.currentScript, app = eu?.dataset.app || location.pathname, CH = "medidor:" + app, MAX = 30;
  const selPronto = eu?.dataset.pronto || "", txtPronto = (eu?.dataset.texto || "").toLowerCase();
  const agora = () => Math.round(performance.now());
  const s = { quando: new Date().toISOString(), versao: "", sw: !!navigator.serviceWorker?.controller, rede: navigator.connection?.effectiveType || "", online: navigator.onLine,
    fcp: null, lcp: null, dom: null, carga: null, pronto: null, longas: 0, longasMs: 0 };
  const obs = (tipo, f) => { try { new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type: tipo, buffered: true }); } catch (e) {} };
  obs("paint", (e) => { if (e.name === "first-contentful-paint") s.fcp = Math.round(e.startTime); });
  obs("largest-contentful-paint", (e) => { if (s.pronto == null) s.lcp = Math.round(e.startTime); });
  obs("longtask", (e) => { if (e.startTime < 30000) { s.longas++; s.longasMs += Math.round(e.duration); } });
  const ok = () => { if (!selPronto) return false; const el = document.querySelector(selPronto); return !!el && (!txtPronto || (el.textContent || "").toLowerCase().includes(txtPronto)); };
  const marca = () => { if (s.pronto == null && ok()) s.pronto = agora(); };
  let mo = null;
  const liga = () => { marca(); if (s.pronto != null || !selPronto) return; mo = new MutationObserver(() => { marca(); if (s.pronto != null) mo.disconnect(); }); mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true }); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", liga, { once: true }); else liga();
  window.medidorPronto = () => { if (s.pronto == null) s.pronto = agora(); };   // o app pode marcar "pronto" sozinho
  let salvo = false;
  function salva() {
    if (salvo) return; salvo = true; mo?.disconnect();
    const n = performance.getEntriesByType("navigation")[0];
    if (n) { s.dom = Math.round(n.domContentLoadedEventEnd); s.carga = Math.round(n.loadEventEnd) || null; }
    s.versao = String(window.BCBR_VERSAO || window.CONFIG?.VERSION || document.querySelector('meta[name="versao"]')?.content || "");
    const rs = performance.getEntriesByType("resource").filter((r) => r.startTime < 60000);
    s.arquivos = rs.length;
    s.kbBaixados = Math.round(rs.reduce((a, r) => a + (r.transferSize || 0), 0) / 1024);
    s.kbUsados = Math.round(rs.reduce((a, r) => a + (r.decodedBodySize || 0), 0) / 1024);
    s.doCache = rs.filter((r) => r.transferSize === 0 && r.decodedBodySize > 0).length;
    s.lentos = rs.slice().sort((a, b) => b.duration - a.duration).slice(0, 5).map((r) => {
      let u = r.name; try { const x = new URL(r.name); u = (x.origin === location.origin ? "" : x.host) + x.pathname; } catch (e) {}   // sem ?query: não guarda chave nem sessão
      return [u.slice(-80), Math.round(r.duration), Math.round((r.transferSize || 0) / 1024)];
    });
    try { const l = JSON.parse(localStorage.getItem(CH) || "[]"); l.push(s); localStorage.setItem(CH, JSON.stringify(l.slice(-MAX))); } catch (e) {}
  }
  setTimeout(salva, 60000);
  addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") salva(); });
  addEventListener("pagehide", salva);

  // Painel: ?medir no endereço
  if (!new URLSearchParams(location.search).has("medir")) return;
  const med = (a) => { const v = a.filter((x) => typeof x === "number").sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const seg = (ms) => ms == null ? "–" : (ms / 1000).toFixed(1) + " s";
  function texto(l) {
    const c = ["fcp", "lcp", "dom", "pronto", "longasMs", "kbBaixados", "arquivos"];
    const m = Object.fromEntries(c.map((k) => [k, med(l.map((x) => x[k]))]));
    return [`Medidor ${app}: ${l.length} aberturas`,
      `Medianas: 1ª imagem ${seg(m.fcp)} · maior bloco ${seg(m.lcp)} · página montada ${seg(m.dom)} · pronto ${seg(m.pronto)} · travadas ${m.longasMs ?? "–"} ms · baixou ${m.kbBaixados ?? "–"} KB em ${m.arquivos ?? "–"} arquivos`,
      ...l.slice().reverse().map((x) => `${x.quando.slice(0, 16).replace("T", " ")} v${x.versao} ${x.sw ? "offline-pronto" : "sem-sw"} ${x.rede} | 1ª ${seg(x.fcp)} pronto ${seg(x.pronto)} travadas ${x.longasMs}ms (${x.longas}) | ${x.kbBaixados}KB/${x.arquivos} arq, ${x.doCache} do cache | lentos: ${(x.lentos || []).map((r) => r[0].split("/").pop() + " " + r[1] + "ms").join(", ")}`)].join("\n");
  }
  function painel() {
    let l = []; try { l = JSON.parse(localStorage.getItem(CH) || "[]"); } catch (e) {}
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;inset:auto 8px 8px 8px;max-height:70vh;overflow:auto;z-index:2147483647;background:#1d2024;color:#eef;font:13px/1.45 system-ui,sans-serif;padding:12px;border-radius:12px;box-shadow:0 6px 30px #0008";
    const pre = document.createElement("pre"); pre.style.cssText = "white-space:pre-wrap;margin:0 0 10px;font:12px/1.45 ui-monospace,monospace";
    pre.textContent = l.length ? texto(l) : "Ainda sem medições: use o app normalmente; cada abertura é gravada depois de 1 minuto ou ao sair.";
    const b = (t, f) => { const x = document.createElement("button"); x.textContent = t; x.style.cssText = "min-height:44px;padding:0 16px;margin-right:8px;border-radius:10px;border:0;font:600 15px system-ui"; x.onclick = f; return x; };
    d.append(pre, b("Copiar", async (e) => { try { await navigator.clipboard.writeText(pre.textContent); e.target.textContent = "Copiado"; } catch (er) { e.target.textContent = "Não copiou"; } }),
      b("Limpar", () => { try { localStorage.removeItem(CH); } catch (e) {} pre.textContent = "Medições apagadas."; }), b("Fechar", () => d.remove()));
    document.body.appendChild(d);
  }
  if (document.readyState === "complete") setTimeout(painel, 500); else addEventListener("load", () => setTimeout(painel, 500), { once: true });
})();
