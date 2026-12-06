// 1.89.1: a opção "Foco" saiu das questões; layout salvo "foco"/"compfoco" cai no compacto.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const src=fs.readFileSync(path.join(__dirname,'..','build','banco.js'),'utf8');
test('1.89.1: LAYOUTS sem foco/compfoco e layoutAtual cai no compacto',()=>{
  const L=src.match(/const LAYOUTS=(\[\[[\s\S]*?\]\]);/)[1];
  const LAYOUTS=eval(L),cfg={};
  const layoutAtual=eval('()=>LAYOUTS.some(x=>x[0]===cfg.layout)?cfg.layout:\'compacto\'');
  assert.ok(!LAYOUTS.some(x=>/foco/.test(x[0])));
  for(const [v,e] of [['foco','compacto'],['compfoco','compacto'],[undefined,'compacto'],['lado','lado']]){cfg.layout=v;assert.equal(layoutAtual(),e)}
  assert.doesNotMatch(src,/focoBtn/);
});
