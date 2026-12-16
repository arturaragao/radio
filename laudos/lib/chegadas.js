// 2.14.0: extrato do Banco de Laudos (quando chegaram laudos, de onde, e os erros de sincronização)
// e sincronização com a extensão em segundo plano, com o Radio aberto em qualquer tela (não só no Banco).
import CONFIG from "../config.js";
import * as db from "./db.js";
import { sincronizar } from "./nuvem.js";
import * as drive from "./drive.js?v=2.8.0";
import { comExtensao, procurarExtensao, tambemAoChegarNovos } from "./ponte.js";

const MAX = 300;

// ---------- extrato (guardado só neste aparelho, em meta "extrato") ----------
export async function registrar(ev) {
  try {
    const l = await db.lerMeta("extrato", []);
    l.unshift({ em: Date.now(), ...ev });
    await db.gravarMeta("extrato", l.slice(0, MAX));
  } catch {}
}
export const lerExtrato = () => db.lerMeta("extrato", []);
export const limparExtrato = () => db.gravarMeta("extrato", []);

// o que um resultado de comExtensao/sincronizar vira no extrato (null = nada a registrar)
export function eventoDe({ ext = null, nuvem = null, onde = "" } = {}) {
  const ev = { tipo: "chegada", onde };
  if (ext?.trazidos) { ev.daExtensao = ext.trazidos; ev.laudos = (ext.chegaram || []).slice(0, 100); }
  if (ext?.levados || ext?.apagadosLa) ev.paraExtensao = (ext.levados || 0) + (ext.apagadosLa || 0);
  if (nuvem?.recebidos) ev.doDrive = nuvem.recebidos;
  if (nuvem?.enviados) ev.paraDrive = nuvem.enviados;
  return ev.daExtensao || ev.paraExtensao || ev.doDrive || ev.paraDrive ? ev : null;
}
export const eventoErro = (e, onde) => ({ tipo: "erro", onde, msg: String(e?.message || e || "erro desconhecido").slice(0, 300), login: !!e?.login });

// ---------- vez única: o Banco e o segundo plano nunca sincronizam ao mesmo tempo ----------
let fila = Promise.resolve();
export function naVez(fn) {
  const p = fila.then(fn, fn);
  fila = p.catch(() => {});
  return p;
}

// ---------- segundo plano (fora da tela do Banco) ----------
const bancoAberto = () => typeof window !== "undefined" && !!window._blMontado;
let rodando = false, ligado = false;
export async function sincronizarFundo() {
  if (rodando || bancoAberto()) return null;
  rodando = true;
  try {
    return await naVez(async () => {
      if (bancoAberto() || !(await procurarExtensao())) return null;
      let ext, nuvem = null;
      try { ext = await comExtensao(); }
      catch (e) { await registrar(eventoErro(e, "extensão (segundo plano)")); return null; }
      // chegou coisa da extensão: já manda ao Drive, se ele estiver ligado neste aparelho (sem abrir janela do Google)
      if (ext.trazidos || ext.levados) {
        try {
          drive.configurar(lerLocal("app.clienteId", "") || CONFIG.clienteId);
          if (drive.configurado() && (!drive.conectado() || !drive.servidorConhecido())) await drive.renovarServidor();
          if (drive.conectado()) nuvem = await sincronizar(drive.adaptador);
        } catch (e) { if (!e?.login) await registrar(eventoErro(e, "Google Drive (segundo plano)")); }
      }
      const ev = eventoDe({ ext, nuvem, onde: "segundo plano" });
      if (ev) await registrar(ev);
      if (ext.trazidos) { try { window.bgBancoLaudosInvalida?.(); } catch {} }
      return ev;
    });
  } finally { rodando = false; }
}
const lerLocal = (k, p) => { try { return JSON.parse(localStorage.getItem(k)) ?? p; } catch { return p; } };

// chamado uma vez quando o Radio abre: confere agora, quando a extensão avisa de laudos novos, ao voltar à aba e a cada 5 min
export function iniciarFundo() {
  if (ligado || typeof window === "undefined") return;
  ligado = true;
  const ir = () => { sincronizarFundo().catch(() => {}); };
  tambemAoChegarNovos(() => setTimeout(ir, 3000));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") ir(); });
  setInterval(() => { if (document.visibilityState === "visible") ir(); }, 5 * 60e3);
  setTimeout(ir, 4000);
}
