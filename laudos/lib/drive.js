// Adaptador Google Drive para nuvem.js. Pasta "Banco de laudos" no Drive do Artur (com a subpasta "imagens").
// Escopo drive.file: o app só enxerga os arquivos que ele mesmo criou. O token vale 1 hora.
// Com sessão pessoal do Google no Radio, o servidor guarda a autorização e renova sem janela, em qualquer aparelho (renovarServidor).
// Sem ela (PC compartilhado, servidor fora), vale o jeito antigo: renova no próximo clique dele (renovarNoClique). Só "Desconectar" desliga.
import { comprimir, descomprimir } from "./nuvem.js";

const ESCOPO = "https://www.googleapis.com/auth/drive.file";
const API = "https://www.googleapis.com/drive/v3";
const UP = "https://www.googleapis.com/upload/drive/v3";
const PASTA = "Banco de laudos";
const PASTA_TIPO = "application/vnd.google-apps.folder";

export class ErroLogin extends Error { constructor() { super("Conecte ao Google Drive"); this.login = true; } }

const ler = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const gravar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };

let clientId = "";
let token = ler("drive.token");
let email = ler("drive.email") || "";
export function configurar(id) { clientId = String(id || "").trim(); }
export const configurado = () => !!clientId;
export const conectado = () => !!token && Date.now() < token.expira - 60e3;
export const jaUsou = () => !!ler("drive.usou");
// renovação no clique: se falhar (janela bloqueada, conta Google fora do navegador), espera 6 h para não ficar abrindo janela
const PAUSA = 6 * 3600e3;
export const podeRenovar = () => !!clientId && jaUsou() && !conectado() && !renovando && servidor !== "ligado" && servidor !== "ligar" && navigator.onLine !== false && !!window.google?.accounts?.oauth2
  && Date.now() - (ler("drive.falhou") || 0) > PAUSA;
let renovando = false;
export async function renovarNoClique() {
  renovando = true;
  try { await conectar(); return true; }
  catch { gravar("drive.falhou", Date.now()); return false; }
  finally { renovando = false; }
}

async function guardarEmail() {
  if (email || !token?.valor) return;
  try {
    const r = await fetch(`${API}/about?fields=user(emailAddress)`, { headers: { Authorization: `Bearer ${token.valor}` } });
    if (r.ok) { const j = await r.json(); if (j?.user?.emailAddress) { email = j.user.emailAddress; gravar("drive.email", email); } }
  } catch {}
}

let gis = null;
function carregarGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();          // o login do Radio já carregou
  gis ||= new Promise((ok, falha) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.onload = ok;
    s.onerror = () => { gis = null; falha(new Error("sem internet para falar com o Google")); };
    document.head.appendChild(s);
  });
  return gis;
}
// carregar antes do toque: a janelinha do Google só abre se vier direto de um clique
export const prepararLogin = () => (clientId ? carregarGis().catch(() => {}) : null);

function guardarToken(valor, segundos) {
  token = { valor, expira: Date.now() + (+segundos || 3600) * 1000 };
  gravar("drive.token", token);
  gravar("drive.usou", true);
  gravar("drive.falhou", null);
  gravar("drive.desligado", null);
  guardarEmail();
}

// ---------- conexão permanente: o servidor do Radio guarda a autorização (cifrada) e entrega um token novo quando a hora vence ----------
// "" = ainda não perguntei; "ligado"; "ligar" = servidor pronto, falta ele autorizar uma vez; "fora" = sem servidor (vale o jeito antigo)
let servidor = "", codigoServidor = "", aoMudar = null;
const sessao = () => { const s = window.BCBR?.sessaoGoogle?.(); return s && !s.shared ? s : null; };
async function pedirServidor(acao, dados = {}) {
  const s = sessao();
  if (!s) throw Object.assign(new Error("entre no Radio com o Google"), { codigo: "sem_sessao" });
  const r = await fetch(`${s.url}/drive/${acao}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.sessionToken}` }, body: JSON.stringify(dados),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.erro || `servidor ${r.status}`), { codigo: j.codigo || String(r.status) });
  return j;
}
let renovacao = null;
// pega um token novo sem janela nenhuma; false = não deu (o estado em "servidor" diz por quê)
export function renovarServidor() {
  if (ler("drive.desligado") || !sessao() || navigator.onLine === false) return Promise.resolve(false);
  renovacao ||= pedirServidor("token").then(
    (j) => { servidor = "ligado"; codigoServidor = ""; guardarToken(j.access_token, j.expires_in); return true; },
    (e) => {
      if (["nao_conectado", "revogado"].includes(e.codigo)) { servidor = "ligar"; codigoServidor = e.codigo; }
      else if (servidor !== "ligado") servidor = "fora";          // queda passageira não desfaz o que já está ligado
      return false;
    },
  ).finally(() => { renovacao = null; try { aoMudar?.(); } catch {} });
  return renovacao;
}
// ele clicou para ligar depois de ter desligado: volta a valer o servidor
export const religar = () => gravar("drive.desligado", null);
// "revogado" = o Google cancelou a autorização; "nao_conectado" = nunca ligou; "" = sem problema. aoMudarEstado: a tela repinta o botão
export const codigoDoServidor = () => (servidor === "ligar" ? codigoServidor : "");
export const aoMudarEstado = (f) => { aoMudar = f; };
export const faltaFixar = () => servidor === "ligar" && !ler("drive.desligado");
export const servidorConhecido = () => !!servidor || !sessao();
export const permanente = () => servidor === "ligado";

const erroJanela = (e) => new Error(e?.type === "popup_closed" ? "a janela do Google foi fechada" : e?.message || e?.type || "login cancelado");
function conectarServidor() {
  const state = crypto.randomUUID();
  return new Promise((ok, falha) => {
    google.accounts.oauth2.initCodeClient({
      client_id: clientId, scope: ESCOPO, ux_mode: "popup", state, ...(email ? { login_hint: email } : {}),
      callback: (r) => {
        if (r.error) return falha(new Error(r.error_description || r.error));
        if (r.state !== state) return falha(new Error("resposta do Google não confere; tente de novo"));
        pedirServidor("conectar", { code: r.code, email }).then((j) => { servidor = "ligado"; codigoServidor = ""; guardarToken(j.access_token, j.expires_in); ok(); }, (e) => {
          if (e.codigo !== "outra_conta") servidor = "fora";          // o próximo clique usa o jeito antigo, para ele não ficar sem sincronizar
          falha(e);
        });
      },
      error_callback: (e) => falha(erroJanela(e)),
    }).requestCode();
  });
}

export async function conectar() {
  if (!clientId) throw new Error("falta o ID do cliente OAuth (Configurações)");
  await carregarGis();
  if (servidor === "ligar") return conectarServidor();
  return new Promise((ok, falha) => {
    const c = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: ESCOPO, ...(email ? { hint: email } : {}),
      callback: (r) => {
        if (r.error) return falha(new Error(r.error_description || r.error));
        guardarToken(r.access_token, r.expires_in);
        ok();
      },
      error_callback: (e) => falha(erroJanela(e)),
    });
    c.requestAccessToken({ prompt: jaUsou() ? "" : "consent" });
  });
}

// desliga em todos os aparelhos (apaga a autorização do servidor). Sem resposta do servidor, este aparelho fica desligado mesmo assim
export async function desconectar() {
  token = null; email = ""; pastas = null;
  gravar("drive.desligado", true);
  for (const k of ["drive.token", "drive.usou", "drive.email", "drive.pastas"]) gravar(k, null);
  if (sessao() && servidor !== "ligar") {
    try { await pedirServidor("desconectar"); servidor = "ligar"; return; }
    catch (e) { if (e.codigo !== "sem_chave") throw e; }
  }
  // sem revogar no Google: derrubaria também a autorização dos outros aparelhos e, talvez, o acesso aos arquivos já criados
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function req(url, op = {}, tentativa = 0) {
  if (!conectado() && !await renovarServidor()) throw new ErroLogin();
  const r = await fetch(url, { ...op, headers: { ...(op.headers || {}), Authorization: `Bearer ${token.valor}` } });
  if (r.status === 401) { token = null; gravar("drive.token", null); if (!tentativa && await renovarServidor()) return req(url, op, 1); throw new ErroLogin(); }
  if ((r.status === 429 || r.status === 403 || r.status >= 500) && tentativa < 4) {
    const corpo = r.status === 403 ? await r.clone().text() : "";
    if (r.status !== 403 || /rate|quota/i.test(corpo)) { await espera(1000 * 2 ** tentativa); return req(url, op, tentativa + 1); }
  }
  if (!r.ok) throw new Error(`Google Drive ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r;
}
const json = async (url, op) => (await req(url, op)).json();
const q = (s) => encodeURIComponent(s);

async function acharOuCriarPasta(nome, pai) {
  const filtro = `name='${nome}' and mimeType='${PASTA_TIPO}' and trashed=false` + (pai ? ` and '${pai}' in parents` : "");
  const r = await json(`${API}/files?q=${q(filtro)}&fields=files(id)&spaces=drive`);
  if (r.files?.[0]) return r.files[0].id;
  const c = await json(`${API}/files?fields=id`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: nome, mimeType: PASTA_TIPO, ...(pai ? { parents: [pai] } : {}) }),
  });
  return c.id;
}
let pastas = ler("drive.pastas");
async function pastasDoApp() {
  if (pastas) return pastas;
  const raiz = await acharOuCriarPasta(PASTA);
  pastas = { raiz, imagens: await acharOuCriarPasta("imagens", raiz) };
  gravar("drive.pastas", pastas);
  return pastas;
}

function multipart(meta, blob) {
  const b = "lv" + Math.random().toString(36).slice(2);
  return {
    headers: { "Content-Type": `multipart/related; boundary=${b}` },
    body: new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${blob.type || "application/octet-stream"}\r\n\r\n`,
      blob, `\r\n--${b}--`]),
  };
}

export async function hashDe(blob) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function listarImagens() {
  const { imagens } = await pastasDoApp();
  const out = [];
  let pag = "";
  do {
    const r = await json(`${API}/files?q=${q(`'${imagens}' in parents and trashed=false`)}&fields=nextPageToken,files(id,name,createdTime,appProperties)&pageSize=1000${pag ? `&pageToken=${pag}` : ""}`);
    out.push(...(r.files || []));
    pag = r.nextPageToken || "";
  } while (pag);
  return out.sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)));
}
let mapaImgs = null;
async function mapaImagens() {
  if (mapaImgs) return mapaImgs;
  const m = new Map();
  for (const f of await listarImagens()) {
    if (f.appProperties?.hash && !m.has("h:" + f.appProperties.hash)) m.set("h:" + f.appProperties.hash, f.id);
    if (!m.has("n:" + f.name)) m.set("n:" + f.name, f.id);
  }
  return (mapaImgs = m);
}
// arquivos [{id, name, createdTime, appProperties}] (do mais antigo ao mais novo) + ids usados pelos laudos -> ids a apagar.
// Repetida = mesmo nome ou mesmo hash. Nunca apaga uma imagem que algum laudo usa.
export function escolherRepetidas(arquivos, usados) {
  const grupos = new Map();
  const pai = new Map();
  const raiz = (x) => { while (pai.get(x) !== x) x = pai.get(x); return x; };
  const unir = (a, b) => { const ra = raiz(a), rb = raiz(b); if (ra !== rb) pai.set(rb, ra); };
  const primeiro = new Map();
  for (const f of arquivos) {
    pai.set(f.id, f.id);
    for (const k of ["n:" + f.name, f.appProperties?.hash ? "h:" + f.appProperties.hash : ""].filter(Boolean)) {
      if (primeiro.has(k)) unir(primeiro.get(k), f.id); else primeiro.set(k, f.id);
    }
  }
  for (const f of arquivos) { const r = raiz(f.id); if (!grupos.has(r)) grupos.set(r, []); grupos.get(r).push(f.id); }
  const apagar = [];
  for (const ids of grupos.values()) {
    if (ids.length < 2) continue;
    const fica = ids.some((id) => usados.has(id)) ? null : ids[0];
    for (const id of ids) if (id !== fica && !usados.has(id)) apagar.push(id);
  }
  return apagar;
}

// o "version" do Drive muda sozinho (indexação, abrir o arquivo) e fazia baixar os meses de novo: vale a soma do CONTEÚDO
const versaoDe = (f) => f.md5Checksum || f.version;

export const adaptador = {
  async listar() {
    const { raiz } = await pastasDoApp();
    const out = [];
    let pag = "";
    do {
      const r = await json(`${API}/files?q=${q(`'${raiz}' in parents and trashed=false and mimeType!='${PASTA_TIPO}'`)}&fields=nextPageToken,files(id,name,md5Checksum,version)&pageSize=1000${pag ? `&pageToken=${pag}` : ""}`);
      for (const f of r.files || []) if (/^(laudos-.*|preferencias)\.json\.gz$/.test(f.name)) out.push({ nome: f.name, id: f.id, versao: versaoDe(f) });
      pag = r.nextPageToken || "";
    } while (pag);
    return out;
  },
  async ler(id) { return descomprimir(await (await req(`${API}/files/${id}?alt=media`)).blob()); },
  async versao(id) { return versaoDe(await json(`${API}/files/${id}?fields=md5Checksum,version`)); },
  async gravar(nome, id, regs) {
    const blob = await comprimir(regs);
    if (id) {
      const r = await json(`${UP}/files/${id}?uploadType=media&fields=id,md5Checksum,version`, { method: "PATCH", headers: { "Content-Type": "application/gzip" }, body: blob });
      return { id: r.id, versao: versaoDe(r) };
    }
    const { raiz } = await pastasDoApp();
    const r = await json(`${UP}/files?uploadType=multipart&fields=id,md5Checksum,version`, { method: "POST", ...multipart({ name: nome, parents: [raiz], mimeType: "application/gzip" }, blob) });
    return { id: r.id, versao: versaoDe(r) };
  },
  // nada repetido: antes de enviar, procura uma imagem igual (mesmo conteúdo = mesmo hash SHA-256, ou mesmo nome
  // "acesso_i" das que foram enviadas antes do hash existir) e reaproveita
  async enviarImagem(nome, blob) {
    const mapa = await mapaImagens();
    const hash = await hashDe(blob);
    const ja = mapa.get("h:" + hash) || mapa.get("n:" + nome);
    if (ja) return ja;
    const { imagens } = await pastasDoApp();
    const id = (await json(`${UP}/files?uploadType=multipart&fields=id`, {
      method: "POST", ...multipart({ name: nome, parents: [imagens], appProperties: { hash } }, blob),
    })).id;
    mapa.set("h:" + hash, id);
    mapa.set("n:" + nome, id);
    return id;
  },
  // apaga as cópias repetidas que já estão no Drive (fica a que algum laudo usa; se nenhum usa, a mais antiga)
  async limparRepetidas(usados) {
    const apagar = escolherRepetidas(await listarImagens(), usados);
    for (const id of apagar) await req(`${API}/files/${id}`, { method: "DELETE" });
    mapaImgs = null;
    return apagar.length;
  },
  async apagarArquivo(id) { await req(`${API}/files/${id}`, { method: "DELETE" }); mapaImgs = null; },
  async baixarImagem(id) { return (await req(`${API}/files/${id}?alt=media`)).blob(); },
};
