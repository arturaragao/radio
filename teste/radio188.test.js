// Radio 1.88.0: selecao da grande area (arvore compartilhada Estudar/Flashcards), fila de sincronizacao sem faixa de pendencia,
// backoff 30 s -> 5 min, vigia contra envio pendurado. Dados 100% ficticios.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const raiz = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(raiz, 'app.js'), 'utf8');
function fn(nome) {
  const i = app.indexOf('function ' + nome + '(');
  assert.ok(i >= 0, 'funcao ausente: ' + nome);
  let d = 0, j = app.indexOf('{', i);
  for (let k = j; k < app.length; k++) { const c = app[k]; if (c === '{') d++; else if (c === '}' && --d === 0) return app.slice(i, k + 1); }
  throw new Error('chaves nao fecham: ' + nome);
}

test('4: selecao por prefixo — marcar a grande area marca tudo dentro, estado parcial e area coberta', () => {
  const c = {};
  vm.runInNewContext(fn('selEstado') + fn('selToggle') + ';ctx.selEstado=selEstado;ctx.selToggle=selToggle', Object.assign(c, { ctx: c }));
  const T = (a, k) => Array.from(c.selToggle(a, k));
  const AREA = 'neuro|', TEMA = 'neuro|Vascular|', SUB = 'neuro|Vascular|AVC';
  assert.equal(c.selEstado([], AREA), '');
  assert.equal(c.selEstado([SUB], AREA), 'part', 'filho marcado: area parcial');
  assert.equal(c.selEstado([SUB], TEMA), 'part');
  assert.equal(c.selEstado([SUB], SUB), 'on');
  let sel = T([SUB], AREA);
  assert.deepEqual(sel, [AREA], 'marcar a area absorve filhos ja marcados');
  assert.equal(c.selEstado(sel, TEMA), 'on'); assert.equal(c.selEstado(sel, SUB), 'on', 'tudo dentro fica marcado');
  assert.equal(c.selEstado(sel, 'tor|'), '', 'outra area intacta');
  assert.deepEqual(T(sel, SUB), [AREA], 'filho de area marcada nao muda');
  assert.deepEqual(T(sel, AREA), [], 'desmarcar a area');
  assert.deepEqual(T(['tor|'], AREA), ['tor|', AREA]);
});

test('4: cabecalho da grande area tem o circulo de selecao depois da contagem (Estudar e Flashcards usam o mesmo arvNos)', () => {
  const c = { esc: s => String(s ?? '').replaceAll('"', '&quot;'), norm: s => String(s).toLowerCase(), ek: s => JSON.stringify(s), stp() {} };
  vm.runInNewContext(fn('selEstado') + fn('selToggle') + fn('arvNos') + ';ctx.arvNos=arvNos;ctx.selEstado=selEstado', Object.assign(c, { ctx: c }));
  const tema = { k: 'neuro|Vascular|', nm: 'Vascular', n: 2, kids: [] };
  const area = { k: 'neuro|', nm: 'Neurorradiologia', n: 5, kids: [tema] };
  const sel = ['neuro|Vascular|'];
  const o = { qn: '', nm: n => n.nm, kids: n => n.kids, ct: n => n.n, open: () => true, key: n => n.k, tglJs: k => `tgl(${k})`, selJs: k => `sel(${k})`, est: k => c.selEstado(sel, k) };
  const html = c.arvNos([area], o);
  const m = html.match(/<div class="trw ar [^"]*"[\s\S]*?<\/div>/)[0];
  assert.match(m, /<span class="ct">5<\/span><span class="ck part"[^>]*aria-checked="mixed"/, 'ck depois da contagem, parcial');
  assert.match(html, /class="trw lf on"/, 'tema marcado em destaque');
  sel.length = 0; sel.push('neuro|');
  assert.match(c.arvNos([area], o), /<span class="ct">5<\/span><span class="ck on"[^>]*aria-checked="true"/);
  assert.match(c.arvNos([area], { ...o, qn: 'zzz' }), /^$/, 'busca sem resultado esconde tudo');
});

test('7: fila — alteracao antiga pendente NAO mostra faixa; so a bolinha amarela (pend)', () => {
  const F = require('../build/sync-fila.js');
  F._mem.clear();
  F.gravaItem({ id: 'outro:1', tipo: 'outro', titulo: 'x', criadoEm: Date.now() - 643 * 60000, payload: { a: 1 } });
  const est = F.estadoResumo();
  assert.equal(est.pendentes, 1);
  assert.equal(est.cls, 'pend');
  assert.equal(est.mostrarFaixa, false, 'sem banner "1 alteracao pendente ... Tentar agora"');
  assert.doesNotMatch(est.faixaTexto, /pendente/);
  F._mem.clear();
});

test('7: fila — falha permanente (conteudo indisponivel/migracao) mostra faixa discreta; falha de rede nao', () => {
  const F = require('../build/sync-fila.js');
  F._mem.clear();
  F.gravaItem({ id: 'outro:2', tipo: 'outro', titulo: 'x', criadoEm: Date.now() - 20 * 60000, payload: { a: 1 } });
  F.aoFalhar(Object.assign(new Error('Failed to fetch'), { name: 'TypeError' }));
  assert.equal(F.estadoResumo().mostrarFaixa, false, 'rede: so a bolinha');
  F.aoFalhar(new Error('Conteúdo da página indisponível; alteração preservada.'));
  const est = F.estadoResumo();
  assert.equal(est.mostrarFaixa, true);
  assert.match(est.faixaTexto, /não pôde ser enviada.*continua salva/);
  assert.equal(F.erroPermanente('Sem internet'), false);
  assert.equal(F.erroPermanente('GitHub 429'), false);
  assert.equal(F.erroPermanente('GitHub 422'), true);
  F._mem.clear();
});

test('7: backoff do reenvio automatico: 30 s, 60 s, 2 min, 4 min e teto de 5 min', () => {
  const F = require('../build/sync-fila.js');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 20].map(F.atrasoBackoff), [30000, 60000, 120000, 240000, 300000, 300000, 300000]);
});

// ---- 7: causa de "1 alteracao presa por 643 min": um envio (PUT/lock) pendurado mantinha `voo` aberto para sempre ----
const { criarSyncNotas } = require('../build/sync-notas.js');
const cp = x => JSON.parse(JSON.stringify(x));
test('7: envio pendurado nao prende a fila — vigia devolve false, a alteracao continua na fila e o proximo envio conclui', async () => {
  const files = new Map(); let n = 0, trava = true;
  const api = async (url, opt = {}) => {
    const u = new URL('https://fake' + url), method = opt.method || 'GET', p = decodeURIComponent(u.pathname.split('/contents/')[1] || '');
    if (trava) return new Promise(() => {});   // rede que nunca responde
    if (method === 'PUT') { const b = JSON.parse(opt.body), f = files.get(p); if (b.sha !== f?.sha) throw Object.assign(Error('HTTP 409'), { status: 409 }); const sha = 's' + (++n); files.set(p, { sha, d: JSON.parse(Buffer.from(b.content, 'base64').toString()) }); return { content: { sha } }; }
    const f = files.get(p); if (!f) throw Object.assign(Error('HTTP 404'), { status: 404 });
    return { sha: f.sha, etag: '"' + f.sha + '"', content: Buffer.from(JSON.stringify(f.d)).toString('base64') };
  };
  const m = new Map(), storage = { get length() { return m.size }, key: i => [...m.keys()][i], getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
  const falhas = [];
  const s = criarSyncNotas({ api, repo: 'fake/test', storage, atraso: 100000, aparelhoId: 'teste', limiteEnvioMs: 60, aoFalhar: e => falhas.push(e) });
  const pagina = { id: 'p188', titulo: 'p188', pasta: '', ordem: 10, atualizado: '2026-12-06T10:00:00Z', doc: { v: 1, blocos: [{ id: 'b1', atualizado: '2026-12-06T10:00:00Z', conteudo: { type: 'paragraph', content: [{ type: 'text', text: 'texto' }] } }] } };
  s.salvarPagina(cp(pagina));
  assert.equal(s.estado().pendentes, 1);
  const t0 = Date.now();
  assert.equal(await s.enviar(), false, 'vigia encerra o envio pendurado');
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(s.estado().pendentes, 1, 'nada se perde');
  assert.match(s.estado().erro, /demorou demais/);
  assert.equal(falhas.length, 1, 'aoFalhar agenda o reenvio com backoff');
  trava = false;
  assert.equal(await s.enviar(), true, 'proximo envio conclui');
  assert.equal(s.estado().pendentes, 0);
  assert.ok(files.has('notas/paginas/p188.json'));
});
