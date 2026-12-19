// Regressões da versão 2.15.0 (Notas + Kit UI v3): proteção contra perda de texto, celular, performance e contraste.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const raiz = path.resolve(__dirname, '..');
const ler = p => fs.readFileSync(path.join(raiz, p), 'utf8').replace(/\r\n/g, '\n');

test('2.15.0 offline.js: storage.persist sempre chamado e ofDesligar preserva imagens pendentes em bcbr-img', async () => {
  const src = ler('build/offline.js');
  let persistChamado = 0;
  const apagadosCache = [], removidosChaves = [];
  const imgKeys = [
    { url: 'https://app/img/nota-pend1.jpg' },
    { url: 'https://app/img/nota-ok2.jpg' },
    { url: 'https://app/img/nota%20%C3%A3.png' },
  ];
  const imgCache = {
    keys: async () => imgKeys,
    delete: async k => { removidosChaves.push(k.url); },
  };
  let confirmMsg = '';
  const ctx = vm.createContext({
    window: { ntImgsPendentes: () => ['nota-pend1.jpg', 'nota ã.png'], addEventListener() {} },
    document: { addEventListener() {}, getElementById: () => null, visibilityState: 'visible' },
    localStorage: { getItem: () => '1', setItem() {}, removeItem() {} },
    navigator: {
      onLine: true,
      storage: { persist: async () => { persistChamado++; return true; }, estimate: async () => ({ usage: 0 }) },
      serviceWorker: { getRegistration: async () => null, getRegistrations: async () => [], register: async () => ({}) },
    },
    caches: {
      keys: async () => ['bcbr-2.15.0', 'bcbr-img'],
      delete: async k => { apagadosCache.push(k); return true; },
      open: async n => n === 'bcbr-img' ? imgCache : null,
    },
    confirm: msg => { confirmMsg = msg; return true; },
    setTimeout: (fn) => { if (fn) fn(); return 0; },
    setInterval: () => 0,
    clearTimeout() {},
    Promise, Set, Map, Array, Object, String, Number, Date, Math, JSON,
    encodeURIComponent, decodeURIComponent,
  });
  ctx.window.localStorage = ctx.localStorage;
  const srcSemTimer = src.replace(/\nsetTimeout\(\(\)=>\{[\s\S]*?\},1000\);\s*$/, '\n(async()=>{' + src.match(/setTimeout\(\(\)=>\{([\s\S]*?)\},1000\);/)[1] + '})();');
  vm.runInContext(srcSemTimer, ctx);
  await new Promise(r => setImmediate(r));
  assert.ok(persistChamado >= 1, 'storage.persist deve rodar mesmo sem Baixar offline ativo');

  await ctx.ofDesligar();
  assert.match(confirmMsg, /2.*imagem|2/, 'confirm deve avisar sobre imagens pendentes');
  assert.deepEqual(apagadosCache, ['bcbr-2.15.0'], 'nao pode apagar cache bcbr-img inteiro com pendencias');
  assert.deepEqual(removidosChaves, ['https://app/img/nota-ok2.jpg'], 'deve apagar apenas imagens ja enviadas');
});

test('2.15.0 sync-notas.js: conflito no mesmo bloco salva perdedor em notas-recuperadas', async () => {
  const src = ler('build/sync-notas.js');
  const ctx = vm.createContext({ Promise, Set, Map, Array, Object, String, Number, Date, Math, JSON, Error, RegExp, encodeURIComponent, decodeURIComponent, unescape, escape, btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary'), setTimeout: (fn) => { const t = setTimeout(fn, 0); t.unref?.(); return t; }, clearTimeout });
  vm.runInContext(src, ctx);
  const arquivos = new Map();
  const puts = [];
  const docRemoto = {
    id: 'p1', titulo: 'Neuro', pasta: '', ordem: 0, atualizado: '2026-12-19T12:00:00.000Z',
    doc: { v: 1, blocos: [{ id: 'b1', atualizado: '2026-12-19T12:00:00.000Z', conteudo: { type: 'paragraph', content: [{ type: 'text', text: 'versao PC' }] } }] }
  };
  arquivos.set('notas/paginas/p1.json', { d: docRemoto, sha: 'sha-remoto-1' });
  arquivos.set('notas/indice.json', { d: [{ id: 'p1', titulo: 'Neuro', pasta: '', ordem: 0, atualizado: docRemoto.atualizado, sha: 'sha-remoto-1' }], sha: 'sha-idx-1' });

  let seq = 1, conflitosReportados = 0;
  const api = async (url, opt = {}) => {
    const m = url.match(/contents\/(.+)$/);
    const p = m ? m[1] : url;
    if ((opt.method || 'GET') === 'GET') {
      const a = arquivos.get(p);
      if (!a) throw Object.assign(new Error('404'), { status: 404 });
      const raw = JSON.stringify(a.d);
      if (opt.accept === 'raw') return { text: async () => raw };
      return { content: Buffer.from(raw).toString('base64'), sha: a.sha, etag: 'e-' + a.sha };
    }
    const body = JSON.parse(opt.body);
    const decoded = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
    puts.push({ p, decoded });
    const novoSha = 'sha-' + (++seq);
    arquivos.set(p, { d: decoded, sha: novoSha });
    return { content: { sha: novoSha }, etag: 'e-' + novoSha };
  };

  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k), get length() { return mem.size; }, key: i => [...mem.keys()][i] };
  const sync = ctx.criarSyncNotas({ api, repo: 'u/r', storage, atraso: 5, atrasoGrande: 5, aoResolverConflito: (_id, n) => { conflitosReportados += n; } });
  await sync.pronto;
  // Salva versao local mais antiga no mesmo bloco b1 (sem baseSha conhecida -> forca uniao!)
  sync.salvarPagina({
    id: 'p1', titulo: 'Neuro', pasta: '', ordem: 0, atualizado: '2026-12-19T11:50:00.000Z',
    doc: { v: 1, blocos: [{ id: 'b1', atualizado: '2026-12-19T11:50:00.000Z', conteudo: { type: 'paragraph', content: [{ type: 'text', text: 'versao Celular offline' }] } }] }
  });
  const ok = await sync.enviar();
  assert.equal(ok, true);
  assert.equal(conflitosReportados, 1, 'deve reportar 1 conflito de bloco');
  const rec = arquivos.get('notas/paginas/notas-recuperadas.json');
  assert.ok(rec, 'notas-recuperadas deve ser criada');
  assert.match(JSON.stringify(rec.d.doc), /versao Celular offline/, 'versao perdedora deve estar salva em notas-recuperadas');
  const p1Final = arquivos.get('notas/paginas/p1.json');
  assert.match(JSON.stringify(p1Final.d.doc), /versao PC/, 'versao mais nova continua na pagina');
});

test('2.15.0 sync-notas.js: lote de paginas coalesce indice em 1 unico PUT', async () => {
  const src = ler('build/sync-notas.js');
  const ctx = vm.createContext({ Promise, Set, Map, Array, Object, String, Number, Date, Math, JSON, Error, RegExp, encodeURIComponent, decodeURIComponent, unescape, escape, btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary'), setTimeout: (fn) => { const t = setTimeout(fn, 0); t.unref?.(); return t; }, clearTimeout });
  vm.runInContext(src, ctx);
  const arquivos = new Map();
  let putsIndice = 0, seq = 1;
  arquivos.set('notas/indice.json', { d: [], sha: 'idx0' });
  const api = async (url, opt = {}) => {
    const p = url.match(/contents\/(.+)$/)?.[1] || url;
    if ((opt.method || 'GET') === 'GET') {
      const a = arquivos.get(p);
      if (!a) throw Object.assign(new Error('404'), { status: 404 });
      return { content: Buffer.from(JSON.stringify(a.d)).toString('base64'), sha: a.sha, etag: 'e' + a.sha };
    }
    if (p === 'notas/indice.json') putsIndice++;
    const decoded = JSON.parse(Buffer.from(JSON.parse(opt.body).content, 'base64').toString('utf8'));
    const novoSha = 's' + (++seq);
    arquivos.set(p, { d: decoded, sha: novoSha });
    return { content: { sha: novoSha }, etag: 'e' + novoSha };
  };
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k), get length() { return mem.size; }, key: i => [...mem.keys()][i] };
  const sync = ctx.criarSyncNotas({ api, repo: 'u/r', storage, atraso: 50000 });
  await sync.pronto;
  await sync.listarPaginas();
  sync.salvarPagina({ id: 'a1', titulo: 'A1', pasta: '', ordem: 0, atualizado: '2026-12-19T12:00:00Z', doc: { v: 1, blocos: [{ id: 'b1', atualizado: '2026-12-19T12:00:00Z', conteudo: { type: 'paragraph', content: [{ type: 'text', text: '1' }] } }] } });
  sync.salvarPagina({ id: 'a2', titulo: 'A2', pasta: '', ordem: 1, atualizado: '2026-12-19T12:00:00Z', doc: { v: 1, blocos: [{ id: 'b2', atualizado: '2026-12-19T12:00:00Z', conteudo: { type: 'paragraph', content: [{ type: 'text', text: '2' }] } }] } });
  sync.salvarPagina({ id: 'a3', titulo: 'A3', pasta: '', ordem: 2, atualizado: '2026-12-19T12:00:00Z', doc: { v: 1, blocos: [{ id: 'b3', atualizado: '2026-12-19T12:00:00Z', conteudo: { type: 'paragraph', content: [{ type: 'text', text: '3' }] } }] } });
  const ok = await sync.enviar();
  assert.equal(ok, true);
  assert.equal(putsIndice, 1, '3 paginas enviadas juntas devem atualizar notas/indice.json em 1 unico PUT');
  assert.equal(arquivos.get('notas/indice.json').d.length, 3);
});

test('2.15.0 notas.js / notas2.js / Kit UI v3: travas estruturais de protecao, celular e performance', () => {
  const n1 = ler('build/notas.js'), n2 = ler('build/notas2.js'), head = ler('fonte/artefato-head.html'), css = ler('build/notas.css'), sw = ler('sw.js'), idx = ler('index.html');
  assert.match(n1, /function ntGaranteToggleMontado\(/);
  assert.match(n1, /window\.ntImgsPendentes=/);
  assert.match(n1, /function ntToastDesfazer\(/);
  assert.match(n1, /function ntRedeEconomica\(/);
  assert.match(n1, /function ntSoTextoEmBloco\(/);
  assert.match(n1, /function ntTocHtml\(/);
  assert.match(n1, /interactive-widget=resizes-content|visualViewport/);
  assert.match(head, /interactive-widget=resizes-content/);
  assert.match(n2, /ntJsonContemTexto/);
  assert.match(sw, /vendor\/kit-ui\/kit-ui\.css/);
  assert.match(sw, /vendor\/kit-ui\/kit-ui\.js/);
  assert.match(idx, /vendor\/kit-ui\/kit-ui\.css/);
  assert.match(idx, /vendor\/kit-ui\/kit-ui\.js/);
  // Recortar so apaga dentro do .then() do clipboard.write
  const copia = n1.slice(n1.indexOf('function ntCopiaRica('), n1.indexOf('const NT_IMG_PADRAO='));
  assert.ok(copia.indexOf('navigator.clipboard.write(') < copia.indexOf('if(corta)'), 'if(corta) deve rodar apos write()');
  // Sem touchmove anonimo global permanente passive:false (apenas ntToqueMoveAtivo dinamico)
  assert.doesNotMatch(n1, /document\.addEventListener\('touchmove',e=>\{[^}]*passive:false/);
  assert.match(n1, /document\.addEventListener\('touchmove',e=>\{[\s\S]{0,240}\},\s*\{passive:true\}\)/);
  assert.match(n1, /document\.addEventListener\('touchmove',ntToqueMoveAtivo,\{passive:false\}\)/);
  assert.match(n1, /document\.removeEventListener\('touchmove',ntToqueMoveAtivo,\{passive:false\}\)/);
  // Contraste de todas as 9 cores do editor nos dois temas >= 4.5
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const razao = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  for (const [tema, re, bgs] of [
    ['dark', /:root\[data-theme="dark"\] \.nt-ed[^{]*\{([^}]+)\}/, ['#221e1a', '#2f2923', '#3a332b']],
    ['light', /:root\[data-theme="light"\] \.nt-ed[^{]*\{([^}]+)\}/, ['#f6efe4', '#fffaf2', '#f1e7d8']],
  ]) {
    const m = css.match(re); assert.ok(m, tema);
    for (const [, k, v] of m[1].matchAll(/--(ntc-[\w-]+):(#[0-9a-fA-F]{6})/g)) {
      for (const bg of bgs) assert.ok(razao(v, bg) >= 4.5, `${tema} --${k} (${v}) sobre ${bg} = ${razao(v, bg).toFixed(2)}`);
    }
  }
});
