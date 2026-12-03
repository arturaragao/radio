// 1.76.0: reserva de cota do GitHub na importação/fila de imagens (decisão pura + espera). Sem rede, sem navegador.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../build/notas.js'),'utf8');
const ini=src.indexOf('const NT_COTA_MIN'),fim=src.indexOf('async function ntImgEnvia');
assert.ok(ini>0&&fim>ini);
const carrega=(bcbr)=>{const ctx={window:{BCBR:bcbr},setTimeout:(f)=>{ctx.esperou++;ctx.window.BCBR.cota={rest:5000,reset:0};f()},Date,Math,Number,Promise,esperou:0};vm.createContext(ctx);vm.runInContext(src.slice(ini,fim)+';this.d=ntCotaDecide;this.e=ntCotaEspera;',ctx);return ctx};
test('decisão: pausa só com restante < 1500 e reset no futuro',()=>{
  const {d}=carrega({}),agora=1_000_000_000_000,fut=agora/1000+600;
  assert.deepEqual({...d({rest:1499,reset:fut},agora)},{pausa:true,ate:fut*1000});
  assert.equal(d({rest:1500,reset:fut},agora).pausa,false);
  assert.equal(d({rest:0,reset:agora/1000-5},agora).pausa,false,'reset já passou: cota renovada');
  assert.equal(d(null,agora).pausa,false);assert.equal(d({rest:10,reset:0},agora).pausa,false);
});
test('espera: avisa com HH:MM, espera e retoma sozinho depois do reset',async()=>{
  const fut=Math.floor(Date.now()/1000)+600,ctx=carrega({fmtHora:()=>'12:34',cota:{rest:100,reset:fut}}),av=[];
  await ctx.e(t=>av.push(t),()=>{});
  assert.match(av[0],/^Pausado para não gastar a cota do GitHub — continua às 12:34$/);
  assert.equal(av.at(-1),'');assert.ok(ctx.esperou>=1);
});
test('espera: cancelamento (checa lança) interrompe a pausa',async()=>{
  const ctx=carrega({cota:{rest:1,reset:Math.floor(Date.now()/1000)+600}});
  await assert.rejects(()=>ctx.e(null,()=>{throw Error('cancelado')}),/cancelado/);
});
