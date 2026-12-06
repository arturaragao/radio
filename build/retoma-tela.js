// 1.89.1: ao recarregar (F5/reabrir o PWA) volta para a aba onde estava (Questões/Flashcards retomam o bloco em andamento, que já fica salvo em cfg).
const TELA_LS='bcbr_tela';
let telaPronta=false,telaMexida=false,telaBoot=true;setTimeout(()=>{telaBoot=false},0);   // o go('notas') de ntAbaIni (setTimeout 0, na carga) não conta como navegação
const telaChave=t=>t==='quiz'?'questoes':t==='fcstudy'?'fc':t;
function telaSalva(){if(!telaBoot)telaMexida=true;if(!telaPronta&&tela==='notas')return;try{localStorage.setItem(TELA_LS,telaChave(tela))}catch(e){}}   // antes de restaurar, o 'notas' inicial não apaga o salvo; qualquer go() antes dos dados cancela a restauração
function telaAlvoOk(a){return a==='questoes'?(!!sess&&!sess.fim)||qBlocos().length>0:a==='fc'?(!!fq&&!fq.fim)||fcBlocosAbertos().length>0:!['notas','config','quiz','fcstudy','preliminares','banco-laudos'].includes(a)&&TABS.some(x=>x[0]===a)}
(function(){
  let alvo=null;try{alvo=localStorage.getItem(TELA_LS)}catch(e){}
  if(!alvo||alvo==='notas'){telaPronta=true;return}
  let n=0;const t=setInterval(()=>{
    if(telaMexida||tela!=='notas'||++n>100){clearInterval(t);telaPronta=true;return}   // usuário já navegou, ou 20 s sem dados: desiste
    if(typeof SM==='undefined'||!SM.ok||primeiro)return;
    clearInterval(t);telaPronta=true;
    if(telaAlvoOk(alvo))go(alvo);
  },200);
})();
