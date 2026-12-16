const test=require('node:test'),assert=require('node:assert'),fs=require('fs');
const s=fs.readFileSync(__dirname+'/../build/notas.js','utf8');
test('2.13: pré-carga de todas as imagens da página em fila',()=>{assert.match(s,/function ntPreFila\(/);assert.doesNotMatch(s,/if\(\+\+n>=12\)break/);assert.match(s,/NT_FILA_VIVAS\.size<6/)});
test('2.13: toggle pré-carrega ao passar o mouse e ao montar',()=>{assert.match(s,/mouseover:\(v,e\)=>/);assert.match(s,/ntPreToggle\(c,i\);c\.lazy\.delete\(i\)/)});
test('2.13.1: carrossel decodifica antes de trocar (sem piscar na 1ª troca)',()=>{assert.match(s,/function ntCarDecodifica\(view,ini\)/);assert.match(s,/img\.dataset\.ntDec==='1'\)return vai\(\)/)});
