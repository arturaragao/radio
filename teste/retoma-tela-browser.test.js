// 1.89.1: recarregar a página volta para a aba onde estava (e não para Notas).
const {test}=require('node:test'),assert=require('node:assert/strict');
const {iniciar}=require('./chrome-util.js');

test('Radio 1.89.1: F5 volta para a aba onde estava',{timeout:120000},async t=>{
  const C=await iniciar({porta:8808});t.after(()=>C.fim());
  const {ev,call,ate}=C;
  await C.abre('notas');
  await ev("go('painel')");
  assert.equal(await ev("localStorage.getItem('bcbr_tela')"),'painel');
  await call('Page.reload',{});
  await C.esperaApp();
  await ate("tela==='painel'");
  await ev("go('notas')");
  assert.equal(await ev("localStorage.getItem('bcbr_tela')"),'notas');
  await call('Page.reload',{});
  await C.esperaApp();
  assert.equal(await ev("tela"),'notas');
});