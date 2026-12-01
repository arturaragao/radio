// Regressão: (1) card novo em reaprendizado que acerta Bom/Fácil gradua; (2) merge do shim une resp de blocos diários.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const raiz=path.join(__dirname,'..');
function trecho(src,ini,fim){const i=src.indexOf(ini),j=src.indexOf(fim,i);assert.ok(i>=0&&j>i,'trecho ausente: '+ini);return src.slice(i,j)}

test('fcNext: card novo em reaprendizado + Bom/Fácil gradua (reps=1, due>0)',()=>{
  const fc=fs.readFileSync(path.join(raiz,'build','flashcards.js'),'utf8');
  const DAY=864e5,ctx={Date,Math,DAY,cfg:{},fcFmt:x=>x+'d'};
  vm.createContext(ctx);
  vm.runInContext(trecho(fc,'function fcNext(','const FC_NOTAS'),ctx);
  const novo=[2.5,0,0,0,0,0,0];
  const r=ctx.fcNext(novo,1,false);
  assert.equal(r.again,true);
  const bom=ctx.fcNext(r.st,3,true);
  assert.equal(bom.again,false);assert.equal(bom.st[2],1);assert.ok(bom.st[3]>0);assert.equal(bom.st[1],1);
  const facil=ctx.fcNext(r.st,4,true);
  assert.equal(facil.st[2],1);assert.equal(facil.st[1],4);assert.ok(facil.st[0]>2.5);
  // Errei de novo continua na fila
  assert.equal(ctx.fcNext(r.st,1,true).again,true);
});

test('shim: merge de bloco diário une respostas dos dois aparelhos',()=>{
  const shim=fs.readFileSync(path.join(raiz,'shim.js'),'utf8');
  const ctx={Math,Set,Object,Array,JSON};vm.createContext(ctx);
  vm.runInContext(trecho(shim,'  function mergeProgressoDoc(','    return { ...rem, ...local };')+'    return {...rem,...local};}',ctx);
  const bl=(t0,resp)=>({id:'hoje:2026-12-01',hoje:'2026-12-01',ids:['a','b'],resp,t0,u:t0,fim:false});
  const L={u:2,cfg:{fcBlocos:[bl(200,{a:{t:210}})]}},R={u:1,cfg:{fcBlocos:[bl(100,{b:{t:150}})]}};
  const m=ctx.mergeProgressoDoc('estado',L,R);
  assert.deepEqual(Object.keys(m.cfg.fcBlocos[0].resp).sort(),['a','b']);
  // bloco não diário continua: t0 maior vence
  const nd=(t0,resp)=>({id:'x',hoje:'',ids:['a'],resp,t0,u:t0});
  const m2=ctx.mergeProgressoDoc('estado',{u:2,cfg:{fcBlocos:[nd(200,{a:{t:210}})]}},{u:1,cfg:{fcBlocos:[nd(100,{b:{t:150}})]}});
  assert.deepEqual(Object.keys(m2.cfg.fcBlocos[0].resp),['a']);
});
