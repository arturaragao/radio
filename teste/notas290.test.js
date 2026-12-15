// Radio 2.9.0: regras das Notas conferidas no código (imagem colada menor, lado a lado, Enter no toggle, colar no título do toggle).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'..','build','notas.js'),'utf8'),css=fs.readFileSync(path.join(__dirname,'..','build','notas.css'),'utf8');
test('2.9.0: imagem colada até 48% e nunca maior que o tamanho real',()=>{assert.match(js,/const NT_IMG_PADRAO=48;/);assert.match(js,/Math\.min\(pct,Math\.round\(b\.width\/col\*100\)\)/)});
test('2.9.0: imagens com até 50% ficam lado a lado',()=>{assert.match(js,/n\.attrs\.largura<=50/);assert.match(css,/\.nt-img-wrap\.lado\{display:inline-block/)});
test('2.9.0: Enter no fim do título de toggle fechado ou vazio cria outro toggle',()=>{assert.match(js,/if\(!aberto\|\|vazio\)\{/)});
test('2.9.0: colar no título do toggle vira uma linha só',()=>{assert.match(js,/parent\.type\.name==='detailsSummary'&&c\.childCount>1/);assert.match(js,/function ntParVazio/)});
