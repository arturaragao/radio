// 2.12.0: recorte rente ao conteúdo, original guardado para corrigir e ícones do carrossel
const test=require('node:test'),assert=require('node:assert');
const fs=require('fs'),path=require('path');
const js=fs.readFileSync(path.join(__dirname,'..','build','notas.js'),'utf8');
test('imagem guarda o original e o editor oferece voltar a ele',()=>{
  assert.match(js,/orig:\{default:null,parseHTML:el=>el\.getAttribute\('data-orig'\)/);
  assert.match(js,/orig:cur\.attrs\.orig\|\|cur\.attrs\.src/);
  assert.match(js,/data-a="orig"/);
});
test('recorte rente: limiar adaptado e faixas de borda descartadas',()=>{
  assert.match(js,/function ntFaixaUtil\(v,n\)/);
  assert.match(js,/Math\.max\(8,Math\.min\(24,Math\.round\(p\*0\.12\)\)\)/);
});
test('carrossel com ícones em SVG',()=>{
  assert.match(js,/const NT_ICO=/);
  assert.match(js,/class="nt-car-t" data-a="t"/);
});
