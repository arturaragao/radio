const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(raiz, 'app.js'), 'utf8');
const notas = fs.readFileSync(path.join(raiz, 'build/notas.js'), 'utf8');
const notas2 = fs.readFileSync(path.join(raiz, 'build/notas2.js'), 'utf8');

test('Quick Switcher presente em notas.js, notas2.js e app.js gerado', () => {
  assert.match(notas2, /function ntQuickSwitcher\(\)/);
  assert.doesNotMatch(notas, /onclick="ntQuickSwitcher\(\)"/);
  assert.match(notas, /Alt\+K/);
  assert.match(app, /function ntQuickSwitcher\(\)/);
  assert.match(app, /Ir para p[áa]gina/);
});

test('Barra das Notas centralizada, menu ⋯ na direita com Historico/Atalhos e lateral sem icones', () => {
  assert.match(notas, /<div class="nt-barra-slot" id="nt_barra"><\/div><button type="button" class="b s nt-busca-bt"[^`]*?<\/svg><\/button><button type="button" class="b s nt-pg-opcoes"/);   // 1.88.0: a lupa fica a direita da formatacao, ao lado do menu
  assert.match(notas, /data-hist>Histórico<\/button><button type="button" role="menuitem" data-atalhos>Atalhos<\/button>/);
  assert.doesNotMatch(notas, />📄 \$\{esc\(p\.titulo/);
  assert.doesNotMatch(notas, /▼'\} 📁 \$\{esc\(p\.titulo/);
});

test('Título multi-linha sem sobreposição de Aparece em e scroll extra no fim da página', () => {
  const css = fs.readFileSync(path.join(raiz, 'build/notas.css'), 'utf8');
  assert.match(notas, /<textarea id="nt_titulo" class="nt-pagina-titulo"/);
  assert.match(notas, /function ntTituloAuto\(/);
  assert.match(css, /\.nt-titulo-wrap\{[^}]*display:flex/);
  assert.match(css, /\.nt-aparece-wrap\{position:relative;flex:none/);
  assert.match(css, /\.nt-conteudo #nt_raiz\{[^}]*padding-bottom:50vh/);
});
