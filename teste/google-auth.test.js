const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const fonte = fs.readFileSync(require.resolve('../shim.js'), 'utf8');

function criarAmbiente({ memLocal = new Map(), memSess = new Map(), cacheAuth = null, fetchFn, semCache = false } = {}) {
  const els = new Map();
  const cacheMap = new Map();
  if (cacheAuth) cacheMap.set('./__auth', new Response(JSON.stringify(cacheAuth)));
  const recarregamentos = [];
  const kv = new Map(semCache ? [] : [['f:questoes.json', { txt: '[]' }]]);

  const el = (id) => {
    if (!els.has(id)) els.set(id, { innerHTML: '', value: '', textContent: '' });
    return els.get(id);
  };
  const db = {
    transaction() {
      const tr = {
        objectStore() {
          return {
            get(k) {
              const r = { result: kv.get(k) };
              queueMicrotask(() => r.onsuccess());
              return r;
            },
            put(v, k) {
              kv.set(k, v);
              queueMicrotask(() => tr.oncomplete?.());
            },
          };
        },
      };
      return tr;
    },
  };

  const c = vm.createContext({
    console,
    document: {
      visibilityState: 'visible',
      getElementById: el,
      addEventListener() {},
      createElement: () => ({}),
      head: { appendChild() {} },
      body: { appendChild() {} },
    },
    localStorage: {
      getItem: (k) => memLocal.get(k) || null,
      setItem: (k, v) => memLocal.set(k, String(v)),
      removeItem: (k) => memLocal.delete(k),
    },
    sessionStorage: {
      getItem: (k) => memSess.get(k) || null,
      setItem: (k, v) => memSess.set(k, String(v)),
      removeItem: (k) => memSess.delete(k),
    },
    navigator: { onLine: true },
    window: { addEventListener() {}, BCBR_VERSAO: '1.83.0' },
    location: { search: '', hostname: 'arturaragao.github.io', reload() { recarregamentos.push(true); } },
    setInterval() {},
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    Response,
    indexedDB: { open() { const r = { result: db }; queueMicrotask(() => r.onsuccess()); return r; } },
    caches: {
      open: async () => ({
        match: async (k) => cacheMap.get(k) || null,
        put: async (k, v) => cacheMap.set(k, v),
        delete: async (k) => cacheMap.delete(k),
      }),
    },
    fetch: fetchFn || (async (u) => {
      if (String(u).includes('versao.txt')) return new Response('1.83.0');
      return new Response('{}', { status: 200 });
    }),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  });

  vm.runInContext(fonte, c);
  return { c, memLocal, memSess, cacheMap, els, recarregamentos };
}

test('sessão Google roteia BCBR.api para o Worker proxy sem token GitHub local', async () => {
  const chamadas = [];
  const sess = {
    url: 'https://laudos-ia.teste.workers.dev',
    sessionToken: 'tutu_s1.abc.def',
    email: 'medico@exemplo.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
    shared: false,
  };
  const memLocal = new Map([['bcbr_google_sessao', JSON.stringify(sess)]]);

  const env = criarAmbiente({
    memLocal,
    fetchFn: async (u, opt = {}) => {
      if (String(u).includes('versao.txt')) return new Response('1.83.0');
      chamadas.push({ url: String(u), auth: opt.headers?.Authorization });
      return new Response(JSON.stringify([{ name: 'questoes.json', sha: '123' }]), { status: 200 });
    },
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  await env.c.window.BCBR.api('/repos/arturaragao/banco-cbr-app/contents/dados');
  const chamadaRadio = chamadas.find((x) => x.url.includes('/gh/radio/contents/dados'));
  assert.ok(chamadaRadio, 'deve rotear para /gh/radio/contents/dados');
  assert.equal(chamadaRadio.auth, 'Bearer tutu_s1.abc.def');

  await env.c.window.BCBR.api('/repos/arturaragao/laudos-tutu-dados/contents/preliminares/indice.json');
  const chamadaLaudos = chamadas.find((x) => x.url.includes('/gh/laudos/contents/preliminares/indice.json'));
  assert.ok(chamadaLaudos, 'deve rotear para /gh/laudos/contents/preliminares/indice.json');
});

test('PC compartilhado salva apenas em sessionStorage e não grava ./__auth no CacheStorage', async () => {
  const env = criarAmbiente();
  await new Promise((r) => setImmediate(r));

  await env.c.window.BCBR.salvarSessaoGoogle({
    url: 'https://laudos-ia.teste.workers.dev',
    sessionToken: 'tutu_s1.shared.sig',
    email: 'medico@exemplo.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
    shared: true,
  });

  assert.ok(env.memSess.get('bcbr_google_sessao'), 'sessão deve estar em sessionStorage');
  assert.equal(env.memLocal.get('bcbr_google_sessao'), undefined, 'sessão compartilhada não pode ir para localStorage');
  assert.equal(env.cacheMap.get('./__auth'), undefined, 'PC compartilhado não pode gravar ./__auth no CacheStorage');

  await env.c.window.BCBR.sairGoogle(false);
  assert.equal(env.memSess.get('bcbr_google_sessao'), undefined);
});

test('401 na sessão Google limpa sessão e exibe tela de login', async () => {
  const sess = {
    url: 'https://laudos-ia.teste.workers.dev',
    sessionToken: 'tutu_s1.expirada.sig',
    email: 'medico@exemplo.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
    shared: false,
  };
  const memLocal = new Map([['bcbr_google_sessao', JSON.stringify(sess)]]);
  const env = criarAmbiente({
    memLocal,
    fetchFn: async (u) => {
      if (String(u).includes('versao.txt')) return new Response('1.83.0');
      return new Response('{"erro":"Sessão expirada"}', { status: 401 });
    },
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  await assert.rejects(env.c.window.BCBR.api('/repos/arturaragao/banco-cbr-app/contents/dados'));
  assert.equal(env.memLocal.get('bcbr_google_sessao'), undefined, 'sessão expirada deve ser limpa');
  assert.match(env.els.get('app').innerHTML, /cf_gprep/, 'deve exibir tela de login Google');
});

test('falha 502 com erro do Worker no carregamento inicial exibe motivo, configurações e sair sem deslogar Google', async () => {
  const sess = {
    url: 'https://laudos-ia.teste.workers.dev',
    sessionToken: 'tutu_s1.ativa.sig',
    email: 'medico@exemplo.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
    shared: false,
  };
  const memLocal = new Map([['bcbr_google_sessao', JSON.stringify(sess)]]);
  const env = criarAmbiente({
    memLocal,
    semCache: true,
    fetchFn: async (u) => {
      if (String(u).includes('versao.txt')) return new Response('1.83.0');
      return new Response(
        JSON.stringify({ erro: "Chave do GitHub configurada no Worker para 'radio' foi recusada ou expirou (401).", codigo: 'github_token_invalido', upstreamStatus: 401 }),
        { status: 502, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(env.memLocal.get('bcbr_google_sessao'), '502 upstream não deve apagar a sessão Google');
  const html = env.els.get('app').innerHTML;
  assert.match(html, /recusada ou expirou \(401\)/, 'deve exibir o motivo retornado pelo Worker');
  assert.match(html, /bcbr_cfg_err/, 'deve oferecer botão de Configurações / Chave manual');
  assert.match(html, /bcbr_sair_err/, 'deve oferecer botão de Sair da conta Google');
});

test('carregarDados usa fallback /gh-raw/radio quando git/blobs falha com 502', async () => {
  const chamadas = [];
  const sess = {
    url: 'https://laudos-ia.teste.workers.dev',
    sessionToken: 'tutu_s1.ativa.sig',
    email: 'medico@exemplo.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
    shared: false,
  };
  const memLocal = new Map([['bcbr_google_sessao', JSON.stringify(sess)]]);
  const env = criarAmbiente({
    memLocal,
    semCache: true,
    fetchFn: async (u) => {
      const s = String(u);
      chamadas.push(s);
      if (s.includes('versao.txt')) return new Response('1.83.0');
      if (s.endsWith('/gh/radio/contents/dados')) {
        return new Response(JSON.stringify([{ name: 'questoes.json', sha: 'sha-q1', path: 'dados/questoes.json' }]), { status: 200 });
      }
      if (s.includes('/gh/radio/git/blobs/sha-q1')) {
        return new Response(JSON.stringify({ erro: 'falha temporária no blob' }), { status: 502 });
      }
      if (s.endsWith('/gh-raw/radio/dados/questoes.json')) {
        return new Response(JSON.stringify([{ id: 'q1', n: 1, enunciado: 'Enunciado', alts: { A: 'Alt A' }, gab: 'A' }]), { status: 200 });
      }
      return new Response('[]', { status: 404 });
    },
  });
  await new Promise((r) => setTimeout(r, 60));

  assert.ok(chamadas.some((u) => u.includes('/gh-raw/radio/dados/questoes.json')), 'deve acionar fallback /gh-raw/radio');
  assert.equal(env.c.window.QUESTOES?.length, 1, 'deve carregar as questões pelo fallback');
});
