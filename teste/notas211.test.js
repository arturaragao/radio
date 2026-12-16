// 2.11.0: carrossel de imagens seguidas e editor de recorte nas Notas
const test=require('node:test'),assert=require('node:assert');
const fs=require('fs'),path=require('path');
const js=fs.readFileSync(path.join(__dirname,'..','build','notas.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'..','build','notas.css'),'utf8');
test('carrossel registrado e só para imagens grandes',()=>{
  assert.match(js,/ntColaCursorExt\(\),ntCarrosselExt\(\)\]/);
  assert.match(js,/f\.type\.name==='image'&&!\(f\.attrs\.largura&&f\.attrs\.largura<=50\)/);
  assert.match(css,/\.nt-img-wrap\.nt-car-oc\{display:none\}/);
});
test('recorte: botão na imagem e troca por imagem nova',()=>{
  assert.match(js,/rec\.className='nt-img-rec'/);
  assert.match(js,/async function ntTrocaImagem\(view,pos,blob\)/);
  assert.match(js,/function ntBordasUteis\(cv\)/);
});
