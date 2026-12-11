const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function criaCtx() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'build', 'flashcards.js'), 'utf8');
  const ctx = {
    console,
    Date,
    Math,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    JSON,
    RegExp,
    window: { FC_QUESTOES: [], RESUMOS_IDX: [], RESUMOS_FUNDIDOS: {} },
    norm: (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(),
    esc: (s) => String(s || ''),
    hoje0: () => 0,
    dKey: () => '2026-12-11',
    persist: () => {},
    render: () => {},
    go: () => {},
    toast: () => {},
    scrollTo: () => {},
    Q: [],
    QID: {},
    AREA_BY: { dig: { nome: 'Digestivo' }, fis: { nome: 'Física' }, go: { nome: 'GO' }, msk: { nome: 'MSK' } },
    fcs: {},
    fcAv: {},
    cfg: { fcBlocos: [], fcNovos: 20, fcMax: 100 },
    cards: [],
    fcFrenteChave: (c) => c ? String(c.f || '') : '',
    fcHojeTema: (c) => c ? String(c.tema || '') : '',
    fcHojeData: () => '2026-12-11',
    fcHojeEstado: () => ({ d: '2026-12-11', feitos: [] }),
    fcHojeAtualiza: () => false,
    fcHojeBlocosDia: () => [],
    fcHojeFila: () => [],
    fcStart: () => {},
    fcHojeStart: () => {},
    barra: () => '',
    pct: (a, b) => b ? Math.round((a * 100) / b) : 0,
    tela: 'fc',
    sub: null,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

test('fcErradosFila exclui fisica, fetal, contraste, densito e pediatria, e seleciona errados com imagem', () => {
  const ctx = criaCtx();
  ctx.cards = [
    { id: 'c_dig_err', chave: 'dig|Pâncreas|Cistos', tema: 'Pâncreas', f: 'Cisto pancreático?', v: 'IPMN', fi: ['a.jpg'], incid: 10 },
    { id: 'c_msk_err', chave: 'msk|Joelho|Ligamentos', tema: 'Joelho', f: 'Lesão LCA?', v: 'Segond', fi: ['b.jpg'], incid: 8 },
    { id: 'c_msk_ok',  chave: 'msk|Ombro|Manguito', tema: 'Ombro', f: 'Supra?', v: 'Rotura', fi: ['c.jpg'], incid: 20 },
    { id: 'c_msk_semimg', chave: 'msk|Punho|Tendões', tema: 'Punho', f: 'De Quervain?', v: '1º comp', fi: [], incid: 15 },
    { id: 'c_fis_err', chave: 'fis|Física|Raios X', tema: 'Física', f: 'kVp?', v: 'Penetração', fi: ['d.jpg'], incid: 50 },
    { id: 'c_ped_err', chave: 'ped|Abdome|Intestino', tema: 'Pediatria', f: 'Estenose piloro?', v: 'US', fi: ['e.jpg'], incid: 50 },
    { id: 'c_cont_err', chave: 'cont|Contraste|Iodado', tema: 'Contraste', f: 'Anafilactoide?', v: 'Adrenalina', fi: ['f.jpg'], incid: 50 },
    { id: 'c_cont_sempipe', chave: 'Contraste iodado', tema: 'Contraste iodado', f: 'Nefrotoxicidade?', v: 'Hidratação', fi: ['f2.jpg'], incid: 50 },
    { id: 'c_dens_err', chave: 'dens|Diagnóstico|Critérios', tema: 'Densitometria', f: 'T-score?', v: '-2.5', fi: ['g.jpg'], incid: 50 },
    { id: 'c_fetal_err', chave: 'go|Obstetrícia|Malformações fetais', tema: 'Malformações Fetais', f: 'Hérnia diafragmática fetal?', v: 'Sim', fi: ['h.jpg'], incid: 50 },
    { id: 'c_obs_word', chave: 'go|Ginecologia|Útero', tema: 'Ginecologia', f: 'US obstétrico 1º trimestre?', v: 'Saco', fi: ['h2.jpg'], incid: 50 },
  ];
  ctx.cfg.fcBlocos = [{
    id: 'b_antigo',
    fim: true,
    resp: {
      c_dig_err: { ok: false, t: 100 },
      c_msk_err: { ok: false, t: 100 },
      c_msk_ok:  { ok: true,  t: 200 },
      c_msk_semimg: { ok: false, t: 100 },
      c_fis_err: { ok: false, t: 100 },
      c_ped_err: { ok: false, t: 100 },
      c_cont_err: { ok: false, t: 100 },
      c_cont_sempipe: { ok: false, t: 100 },
      c_dens_err: { ok: false, t: 100 },
      c_fetal_err: { ok: false, t: 100 },
      c_obs_word: { ok: false, t: 100 },
    }
  }];

  const fila = [...ctx.fcErradosFila(25)];
  assert.deepEqual(fila.sort(), ['c_dig_err', 'c_msk_err']);

  // Se c_dig_err foi revisado e acertado no SRS depois do bloco antigo (t=500 > 100, reps=1), sai da fila de erros
  ctx.fcs.c_dig_err = [2.5, 1, 1, 999999, 1, 500, 0];
  assert.deepEqual([...ctx.fcErradosFila(25)], ['c_msk_err']);
  delete ctx.fcs.c_dig_err;

  // Desabilitando "Só com imagem", inclui c_msk_semimg
  ctx.cfg.fcRevSoImg = false;
  const filaSemImg = [...ctx.fcErradosFila(25)];
  assert.deepEqual(filaSemImg.sort(), ['c_dig_err', 'c_msk_err', 'c_msk_semimg']);
});

test('fcBlocoSalvaNovo preserva ate 8 blocos abertos sem rs/hoje', () => {
  const ctx = criaCtx();
  ctx.cards = [{ id: 'c1', f: 'F1', v: 'V1' }];
  ctx.cfg.fcBlocos = Array.from({ length: 8 }, (_, i) => ({
    id: `b${i}`, rs: '', titulo: `B${i}`, ids: ['c1'], i: 0, resp: {}, fim: false, t0: i + 1, u: i + 1
  }));
  ctx.fcBlocoSalvaNovo({ id: 'b_novo', rs: '', titulo: 'Novo', ids: ['c1'], i: 0, resp: {}, fim: false, t0: 100, u: 100 });
  assert.equal(ctx.cfg.fcBlocos.length, 9);
  assert.ok(ctx.cfg.fcBlocos.some(b => b.id === 'b_novo'));
});
