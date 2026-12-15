// Radio 2.9.0: regras das Notas conferidas no código (imagem colada menor, lado a lado, Enter no toggle, colar no título do toggle).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'..','build','notas.js'),'utf8'),css=fs.readFileSync(path.join(__dirname,'..','build','notas.css'),'utf8');
test('2.9.1: imagem colada em 45% nas Notas (100% em Atlas e Aulas)',()=>{assert.match(js,/const NT_IMG_PADRAO=45;/);assert.match(js,/nome==='atlas'\|\|nome==='aulas'/);assert.match(js,/function ntImgLarguraPadrao\(c\)\{return ntPaginaAtlasOuAulas\(c\)\?100:NT_IMG_PADRAO\}/)});
test('2.9.1: cartões de subpágina usam fundo discreto com color-mix',()=>{const m=css.match(/\.nt-plink,\.nt-pm p\.nt-p-link>a\[href\*="\?pagina="\]\{[^}]+\}/);assert.ok(m);assert.match(m[0],/background:color-mix\(/);assert.doesNotMatch(m[0],/background:var\(--card\)/)});
test('2.9.0: imagens com até 50% ficam lado a lado',()=>{assert.match(js,/n\.attrs\.largura<=50/);assert.match(css,/\.nt-img-wrap\.lado\{display:inline-block/)});
test('2.9.0: Enter no fim do título de toggle fechado ou vazio cria outro toggle',()=>{assert.match(js,/if\(!aberto\|\|vazio\)\{/)});
test('2.9.0: colar no título do toggle vira uma linha só',()=>{assert.match(js,/parent\.type\.name==='detailsSummary'&&c\.childCount>1/);assert.match(js,/function ntParVazio/)});
