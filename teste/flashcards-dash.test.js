// 1.89.1: verso dos flashcards — itens "— X" em "Diferenciais cobrados" viram lista com marcadores.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm');
const src=fs.readFileSync(path.join(__dirname,'..','build','flashcards.js'),'utf8').replace(/\\r\\n/g,'\\n');
const fcSecTit=src.match(/^const FC_SEC_TIT=.*$/m)[0];
const ctx={};vm.createContext(ctx);vm.runInContext(fcSecTit+'\n'+src.match(/function fcFormataCard\(html\)\{[\s\S]*?\n\}\r?\nfunction fcTxt/)[0].replace(/function fcTxt$/,''),ctx);

test('1.89.1: "— Item: texto" em Diferenciais cobrados vira <li> separados',()=>{
  const h=ctx.fcFormataCard('<b>Dx</b>.<br>• <b>Na imagem da frente:</b> achado.<br>• <b>Diferenciais cobrados:</b><br>— <b>Sarcoidose</b> <i>(imagem abaixo)</i>: perilinfático — nódulos.<br>— <b>Kaposi</b>: chama.<br>- **Linfoma**: raro.');
  assert.match(h,/<div class="fc-sec-t">Diferenciais cobrados<\/div><ul><li><b>Sarcoidose<\/b>[^]*?<\/li><li><b>Kaposi<\/b>: chama\.<\/li><li><b>Linfoma<\/b>: raro\.<\/li><\/ul>/);
  assert.doesNotMatch(h,/<br>/);
  assert.equal((h.match(/<li>/g)||[]).length,3);
  assert.match(h,/perilinfático — nódulos/);   // travessão no meio da frase fica
});
test('1.89.1: formato antigo com • continua igual',()=>{
  const h=ctx.fcFormataCard('<b>Dx</b>.<br>• <b>Diferenciais cobrados:</b><br>• <b>A</b>: x.<br>• <b>B</b>: y.');
  assert.equal((h.match(/<li>/g)||[]).length,2);
});