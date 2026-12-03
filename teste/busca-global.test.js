const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const raiz = path.resolve(__dirname, '..');
const { criarSyncNotas } = require(path.join(raiz, 'build/sync-notas.js'));
const buscaSrc = fs.readFileSync(path.join(raiz, 'build/busca.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(raiz, 'app.js'), 'utf8');

function criaAmbienteBusca({ syncNotas, paginasAbertas = [], pastas = [], questoes = [], cards = [], pon = {} } = {}) {
  const store = new Map();
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    JSON,
    ntNorma: s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(),
    esc: s => String(s || ''),
    AREA_BY: { torax: { nome: 'Tórax' }, abd: { nome: 'Abdome' } },
    SM: { d: { notasPaginas: { pastas }, tarefas: [], dias: {} }, agenda: [] },
    SyncNotas: syncNotas,
    ntPaginas: () => paginasAbertas,
    Q: questoes,
    QID: Object.fromEntries(questoes.map(q => [q.id, q])),
    pon,
    cards,
    cardBy: id => cards.find(c => c.id === id),
    fcTxt: s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    fcMeta: c => ({ tema: c.tema || '' }),
    fcTags: new Set(),
    fcTema: '',
    fcImg: 'todos',
    fcSec: { nav: false },
    fcBusca: '',
    go: () => {},
    fcEditAbre: () => {},
    ntPainelAbre: async () => {},
    pgAchar: () => null,
    BCBR: { cotaBaixa: () => false },
    localStorage: {
      getItem: k => store.get(k) || null,
      setItem: (k, v) => store.set(k, String(v))
    },
    document: { addEventListener: () => {}, querySelector: () => null, body: { classList: { contains: () => false } } },
    window: {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(buscaSrc, ctx);
  return ctx;
}

test('Ctrl+P: indexa páginas não abertas (inclusive ocultas) e atualiza quando página muda ou é excluída', async () => {
  const paginasRemotas = {
    'notas/indice.json': {
      sha: 'idx1',
      d: [
        { id: 'p1', titulo: 'Tórax Geral', pasta: 'f1', sha: 's1', atualizado: '2026-12-03T10:00:00Z' },
        { id: 'p2', titulo: 'Linfoma MALT', pasta: '', oculta: true, sha: 's2', atualizado: '2026-12-03T10:00:00Z' }
      ]
    },
    'notas/paginas/p1.json': {
      sha: 's1',
      d: {
        id: 'p1', titulo: 'Tórax Geral', pasta: 'f1',
        doc: { v: 1, blocos: [{ id: 'b1', conteudo: { type: 'paragraph', content: [{ type: 'text', text: 'Padrão árvore em brotamento' }] } }] }
      }
    },
    'notas/paginas/p2.json': {
      sha: 's2',
      d: {
        id: 'p2', titulo: 'Linfoma MALT', pasta: '', oculta: true,
        doc: { v: 1, blocos: [{ id: 'b2', conteudo: { type: 'paragraph', content: [{ type: 'text', text: 'Broncograma aéreo persistente' }] } }] }
      }
    }
  };
  const cacheMap = new Map();
  const sync = criarSyncNotas({
    api: async (p, opt) => {
      const rel = p.replace(/^\/repos\/fake\/test\/contents\//, '').split('?')[0];
      const item = paginasRemotas[rel];
      if (!item) { const e = Error('404'); e.status = 404; throw e; }
      if (opt?.accept === 'raw') return item.d;
      return { sha: item.sha, content: Buffer.from(JSON.stringify(item.d)).toString('base64') };
    },
    repo: 'fake/test',
    cache: { get: async k => cacheMap.get(k) || null, set: async (k, v) => cacheMap.set(k, v) },
    atraso: 100000
  });

  await sync.listarPaginas();
  const ctx = criaAmbienteBusca({ syncNotas: sync, pastas: [{ id: 'f1', titulo: 'Resumos' }] });
  await ctx.bgPgHidrata();

  const docs1 = ctx.bgDocs();
  const r1 = ctx.bgBusca('brotamento', docs1, {});
  assert.equal(r1.length, 1);
  assert.equal(r1[0].d.id, 'p1');
  assert.equal(r1[0].d.sub, 'Resumos');

  const r2 = ctx.bgBusca('broncograma', docs1, {});
  assert.equal(r2.length, 1);
  assert.equal(r2[0].d.id, 'p2');
  assert.equal(r2[0].d.sub, 'Notas');

  // Nova página publicada remotamente (simula aula.py / atlas.py / outro aparelho)
  paginasRemotas['notas/indice.json'] = {
    sha: 'idx2',
    d: [
      { id: 'p2', titulo: 'Linfoma MALT', pasta: '', oculta: true, sha: 's2', atualizado: '2026-12-03T10:00:00Z' },
      { id: 'p3', titulo: 'Nódulo Pulmonar', pasta: 'f1', sha: 's3', atualizado: '2026-12-03T11:00:00Z' }
    ]
  };
  paginasRemotas['notas/paginas/p3.json'] = {
    sha: 's3',
    d: {
      id: 'p3', titulo: 'Nódulo Pulmonar', pasta: 'f1',
      doc: { v: 1, blocos: [{ id: 'b3', conteudo: { type: 'paragraph', content: [{ type: 'text', text: 'Sinal do halo invertido' }] } }] }
    }
  };
  await sync.listarPaginas();
  await ctx.bgPgHidrata();

  const docs2 = ctx.bgDocs();
  assert.equal(ctx.bgBusca('halo invertido', docs2, {}).length, 1);
  assert.equal(ctx.bgBusca('brotamento', docs2, {}).length, 0);
});

test('Ctrl+P: busca em todos os campos de questões e flashcards', () => {
  const ctx = criaAmbienteBusca({
    questoes: [
      {
        id: 'q1', n: 42, _a: 'torax', cl: ['Tórax', 'Nódulo'], tags: ['cbr'], pr_tags: ['adenocarcinoma'],
        enunciado: 'Paciente com nódulo semissólido.',
        alts: { A: 'Calcificação em pipoca', B: 'Crescimento rápido' },
        coment: { A: 'Hamartoma tem gordura e calcificação em pipoca.' },
        claudeMd: 'Componente em vidro fosco persistente sugere adenocarcinoma lepídico.'
      }
    ],
    pon: { 'n:q1': 'Anotação pessoal: revisar critérios de Fleischner' },
    cards: [
      { id: 'c1', f: '<b>Sinal do cometa</b>', v: 'Atelectasia redonda associada a asbestose', tg: 'pleura;torax', tema: 'Tórax' },
      { id: 'c2', f: 'Card apagado', v: 'Não deve aparecer', x: true }
    ]
  });

  const docs = ctx.bgDocs();
  assert.equal(ctx.bgBusca('pipoca', docs, {}).length, 1);
  assert.equal(ctx.bgBusca('lepidico', docs, {}).length, 1);
  assert.equal(ctx.bgBusca('fleischner', docs, {}).length, 1);
  assert.equal(ctx.bgBusca('adenocarcinoma', docs, {}).length, 1);

  const fcRes = ctx.bgBusca('asbestose', docs, {});
  assert.equal(fcRes.length, 1);
  assert.equal(fcRes[0].d.tipo, 'flashcard');
  assert.equal(fcRes[0].d.id, 'c1');
  assert.equal(ctx.bgBusca('apagado', docs, {}).length, 0);
});

test('Ctrl+P: subpáginas R3 exibem trilha completa de origem e são encontradas pela trilha ou conteúdo', async () => {
  const paginasRemotas = {
    'notas/indice.json': {
      sha: 'idx1',
      d: [
        { id: 'r3', titulo: 'R3', pasta: 'f_est', sha: 's0' },
        { id: 'us', titulo: 'Ultrassom', pasta: 'f_est', oculta: true, sha: 's1', origem: { tipo: 'divisao', mae: 'r3' } },
        { id: 'msk', titulo: 'MSK', pasta: 'f_est', oculta: true, sha: 's2', origem: { tipo: 'divisao', mae: 'us' } },
        { id: 'quad', titulo: 'Quadril', pasta: 'f_est', oculta: true, sha: 's3', origem: { tipo: 'divisao', mae: 'msk' } }
      ]
    },
    'notas/paginas/r3.json': { sha: 's0', d: { id: 'r3', titulo: 'R3', pasta: 'f_est', doc: { v: 1, blocos: [] } } },
    'notas/paginas/us.json': { sha: 's1', d: { id: 'us', titulo: 'Ultrassom', pasta: 'f_est', oculta: true, origem: { mae: 'r3' }, doc: { v: 1, blocos: [] } } },
    'notas/paginas/msk.json': { sha: 's2', d: { id: 'msk', titulo: 'MSK', pasta: 'f_est', oculta: true, origem: { mae: 'us' }, doc: { v: 1, blocos: [] } } },
    'notas/paginas/quad.json': {
      sha: 's3',
      d: {
        id: 'quad', titulo: 'Quadril', pasta: 'f_est', oculta: true, origem: { mae: 'msk' },
        doc: { v: 1, blocos: [{ id: 'b1', conteudo: { type: 'paragraph', content: [{ type: 'text', text: 'Bursite trocantérica e impacto femoroacetabular' }] } }] }
      }
    }
  };
  const sync = criarSyncNotas({
    api: async (p, opt) => {
      const rel = p.replace(/^\/repos\/fake\/test\/contents\//, '').split('?')[0];
      const item = paginasRemotas[rel];
      if (!item) { const e = Error('404'); e.status = 404; throw e; }
      if (opt?.accept === 'raw') return item.d;
      return { sha: item.sha, content: Buffer.from(JSON.stringify(item.d)).toString('base64') };
    },
    repo: 'fake/test',
    atraso: 100000
  });
  await sync.listarPaginas();
  const ctx = criaAmbienteBusca({ syncNotas: sync, pastas: [{ id: 'f_est', titulo: 'Estudos' }] });
  await ctx.bgPgHidrata();
  const docs = ctx.bgDocs();

  const resTexto = ctx.bgBusca('femoroacetabular', docs, {});
  assert.equal(resTexto.length, 1);
  assert.equal(resTexto[0].d.id, 'quad');
  assert.equal(resTexto[0].d.sub, 'Estudos › R3 › Ultrassom › MSK');

  const resTrilha = ctx.bgBusca('R3 quadril', docs, {});
  assert.equal(resTrilha.length, 1);
  assert.equal(resTrilha[0].d.id, 'quad');
});

test('Ctrl+P: Banco de Laudos e Preliminares aparecem separados com origem clara', () => {
  const ctx = criaAmbienteBusca();
  const blDocs = ctx.bgBancoLaudosDocs([
    { acc: '12345', accOriginal: 'ACC-12345', mod: 'TC', data: '2026-12-01', titulo: 'TC Tórax', pars: ['Nódulo espiculado no lobo superior direito.'] },
    { acc: '99999', titulo: 'Apagado', apagado: true }
  ]);
  assert.equal(blDocs.length, 1);
  assert.equal(blDocs[0].tipo, 'banco_laudo');
  assert.match(blDocs[0].sub, /^Banco de Laudos · TC · 2026-12-01 · ACC-12345$/);

  const res = ctx.bgBusca('espiculado', blDocs, {});
  assert.equal(res.length, 1);
  assert.equal(res[0].d.id, '12345');

  const tipos = Object.fromEntries(vm.runInContext('BG_TIPOS', ctx));
  assert.equal(tipos.banco_laudo, 'Banco de Laudos');
  assert.equal(tipos.laudo, 'Preliminares');
});

test('app.js gerado contém integração completa do Ctrl+P', () => {
  assert.match(appSrc, /bgPgHidrata/);
  assert.match(appSrc, /bgIrFlashcard/);
  assert.match(appSrc, /bgIrBancoLaudos/);
  assert.match(appSrc, /baixarPaginaParaIndice/);
  assert.match(appSrc, /\['flashcard','Flashcards'\]/);
  assert.match(appSrc, /\['banco_laudo','Banco de Laudos'\]/);
  assert.match(appSrc, /\['laudo','Preliminares'\]/);
});
