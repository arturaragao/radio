const test=require('node:test'),assert=require('node:assert'),fs=require('fs');
const s=fs.readFileSync(__dirname+'/../build/notas.js','utf8');
test('2.13: pré-carga de todas as imagens da página em fila',()=>{assert.match(s,/function ntPreFila\(/);assert.doesNotMatch(s,/if\(\+\+n>=12\)break/);assert.match(s,/NT_FILA_VIVAS\.size<6/)});
test('2.13: toggle pré-carrega ao passar o mouse e ao montar',()=>{assert.match(s,/mouseover:\(v,e\)=>/);assert.match(s,/ntPreToggle\(c,i\);c\.lazy\.delete\(i\)/)});
test('2.13.1: carrossel decodifica antes de trocar (sem piscar na 1ª troca)',()=>{assert.match(s,/function ntCarDecodifica\(view,ini\)/);assert.match(s,/img\.dataset\.ntDec==='1'\)return vai\(\)/)});

test('2.13.2: arrasto usa etiqueta pequena, nunca o bloco inteiro, e limpa arrasto preso', () => {
  const fs = require('fs'), s = fs.readFileSync(__dirname + '/../build/notas.js', 'utf8') + fs.readFileSync(__dirname + '/../build/notas2.js', 'utf8');
  if (/setDragImage\(dom/.test(s)) throw new Error('ainda usa o bloco como imagem de arrasto');
  if (!/function ntDragEtiqueta/.test(s) || !/function ntFimArrastoPreso/.test(s)) throw new Error('falta etiqueta ou limpeza');
});

test('2.13.3: editor de recorte não usa a classe nt-rec do recuo (toggle recuado virava tela escura)', () => {
  const fs = require('fs'), css = fs.readFileSync(__dirname + '/../build/notas.css', 'utf8');
  for (const m of css.matchAll(/(^|[},\s])\.nt-rec\{([^}]*)\}/g)) if (/position:fixed/.test(m[2])) throw new Error('nt-rec com position:fixed');
  if (!/\.nt-recorte\{position:fixed/.test(css)) throw new Error('falta .nt-recorte');
});

test('2.13.4: lateral com Atlas fechado, Atlas na ordem das pastas e segurar-arrastar no toque', () => {
  const s = require('fs').readFileSync(__dirname + '/../build/notas.js', 'utf8');
  if (/new Set\(\['atlas-vivo-pasta'/.test(s)) throw new Error('Atlas ainda abre sozinho');
  if (!/function ntToqueFim/.test(s) || !/ntAtlasOrdem/.test(s)) throw new Error('falta arrasto no toque ou ordem do Atlas');
  if (/nt-pt:not\(\.nt-pt-atlas\)/.test(s)) throw new Error('Atlas ainda fora da reordenação');
});

test('2.13.5: cursor fica no bloco ao sincronizar, toggles de imagem fechados nas Notas RM/TC/USG e toggle vazio mais claro', () => {
  const fs = require('fs'), s = fs.readFileSync(__dirname + '/../build/notas.js', 'utf8'), css = fs.readFileSync(__dirname + '/../build/notas.css', 'utf8');
  if (!/const ntFechaImgPg=/.test(s) || !/!ntFechaImgPg\(c\)/.test(s)) throw new Error('toggles de imagem não fecham nas notas');
  if (!/fixo\?\.id&&tr\.docChanged/.test(s)) throw new Error('sincronização não guarda o cursor');
  if (!/nt-tgl-vazio/.test(s) || !/\.nt-tgl-vazio>\.nt-seta\{opacity/.test(css)) throw new Error('falta toggle vazio mais claro');
});
