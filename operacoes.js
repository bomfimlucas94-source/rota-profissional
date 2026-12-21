/* ===== Etapa 2: layout novo da Central + Operações (só frente, sem mudar regra) =====
   Módulo novo e reversível: a Central continua sendo o central.html; este arquivo
   só organiza cabeçalho, Operações, Cadastros e as telas que ainda aguardam as
   etapas 3 (Solicitações unificadas/bate rota) e 4 (Implantação). Nenhum dado
   real é inventado aqui: telas sem backend aparecem marcadas como aguardando. */
(function(){
'use strict';
var esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
var SOLAR="<svg class=\"op-solar\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"421.41 479.59 1077.18 120.81\" role=\"img\" aria-label=\"Solar Cuidados\"><path fill=\"#5f0040\" d=\"M 477.472656 509.753906 C 472.191406 501.0625 468.269531 498.507812 460.433594 498.507812 C 451.058594 498.507812 443.902344 504.640625 443.902344 512.652344 C 443.902344 516.398438 445.605469 519.636719 449.355469 522.191406 C 452.59375 524.40625 452.59375 524.40625 467.589844 530.542969 C 485.992188 538.210938 494.171875 548.433594 494.171875 564.109375 C 494.171875 584.898438 478.664062 600.40625 457.707031 600.40625 C 445.265625 600.40625 434.703125 594.953125 428.058594 585.238281 C 424.308594 579.789062 422.605469 575.355469 421.410156 566.835938 L 438.792969 562.917969 C 439.644531 569.734375 440.324219 572.460938 442.027344 575.355469 C 444.925781 580.808594 451.402344 584.21875 458.386719 584.21875 C 469.121094 584.21875 476.960938 576.210938 476.960938 565.304688 C 476.960938 558.828125 474.234375 553.886719 469.121094 550.308594 C 465.203125 547.753906 465.203125 547.753906 449.867188 541.277344 C 434.019531 534.632812 426.523438 525.261719 426.523438 512.480469 C 426.523438 495.269531 441.175781 482.320312 460.601562 482.320312 C 474.234375 482.320312 483.605469 488.113281 491.273438 501.402344 Z M 477.472656 509.753906\"/><path fill=\"#5f0040\" d=\"M 959.199219 584.21875 L 1002.648438 584.21875 L 1002.648438 600.40625 L 941.988281 600.40625 L 941.988281 486.75 L 959.199219 486.75 Z M 959.199219 584.21875\"/><path fill=\"#5f0040\" d=\"M 1210.53125 479.59375 L 1154.300781 600.40625 L 1172.703125 600.40625 L 1210.191406 518.105469 L 1245.976562 600.40625 L 1264.71875 600.40625 Z M 1210.53125 479.59375\"/><path fill=\"#5f0040\" d=\"M 1463.488281 552.011719 C 1478.652344 548.773438 1488.707031 536.167969 1488.707031 520.148438 C 1488.707031 509.242188 1483.425781 499.019531 1475.074219 493.394531 C 1467.917969 488.625 1459.738281 486.75 1445.085938 486.75 L 1416.371094 486.75 L 1416.371094 600.40625 L 1433.582031 600.40625 L 1433.582031 502.9375 L 1448.324219 502.9375 C 1456.332031 502.9375 1461.273438 504.132812 1465.363281 506.859375 C 1469.453125 509.753906 1472.007812 514.867188 1472.007812 520.320312 C 1472.007812 526.28125 1469.28125 531.734375 1464.851562 534.972656 C 1460.929688 537.699219 1455.308594 538.890625 1447.640625 538.890625 L 1445.269531 538.890625 L 1445.269531 553.90625 L 1477.632812 600.40625 L 1498.589844 600.40625 Z M 1463.488281 552.011719\"/><path fill=\"#FBB040\" d=\"M 771.929688 541.613281 C 771.929688 574.082031 745.605469 600.40625 713.136719 600.40625 C 680.664062 600.40625 654.34375 574.082031 654.34375 541.613281 C 654.34375 509.140625 680.664062 482.820312 713.136719 482.820312 C 745.605469 482.820312 771.929688 509.140625 771.929688 541.613281\"/></svg>";
var SOLAR_BRANCA="<svg class=\"op-solar-branca\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"421.41 479.59 1077.18 120.81\" role=\"img\" aria-label=\"Solar Cuidados\"><path fill=\"#FFFFFF\" d=\"M 477.472656 509.753906 C 472.191406 501.0625 468.269531 498.507812 460.433594 498.507812 C 451.058594 498.507812 443.902344 504.640625 443.902344 512.652344 C 443.902344 516.398438 445.605469 519.636719 449.355469 522.191406 C 452.59375 524.40625 452.59375 524.40625 467.589844 530.542969 C 485.992188 538.210938 494.171875 548.433594 494.171875 564.109375 C 494.171875 584.898438 478.664062 600.40625 457.707031 600.40625 C 445.265625 600.40625 434.703125 594.953125 428.058594 585.238281 C 424.308594 579.789062 422.605469 575.355469 421.410156 566.835938 L 438.792969 562.917969 C 439.644531 569.734375 440.324219 572.460938 442.027344 575.355469 C 444.925781 580.808594 451.402344 584.21875 458.386719 584.21875 C 469.121094 584.21875 476.960938 576.210938 476.960938 565.304688 C 476.960938 558.828125 474.234375 553.886719 469.121094 550.308594 C 465.203125 547.753906 465.203125 547.753906 449.867188 541.277344 C 434.019531 534.632812 426.523438 525.261719 426.523438 512.480469 C 426.523438 495.269531 441.175781 482.320312 460.601562 482.320312 C 474.234375 482.320312 483.605469 488.113281 491.273438 501.402344 Z M 477.472656 509.753906\"/><path fill=\"#FFFFFF\" d=\"M 959.199219 584.21875 L 1002.648438 584.21875 L 1002.648438 600.40625 L 941.988281 600.40625 L 941.988281 486.75 L 959.199219 486.75 Z M 959.199219 584.21875\"/><path fill=\"#FFFFFF\" d=\"M 1210.53125 479.59375 L 1154.300781 600.40625 L 1172.703125 600.40625 L 1210.191406 518.105469 L 1245.976562 600.40625 L 1264.71875 600.40625 Z M 1210.53125 479.59375\"/><path fill=\"#FFFFFF\" d=\"M 1463.488281 552.011719 C 1478.652344 548.773438 1488.707031 536.167969 1488.707031 520.148438 C 1488.707031 509.242188 1483.425781 499.019531 1475.074219 493.394531 C 1467.917969 488.625 1459.738281 486.75 1445.085938 486.75 L 1416.371094 486.75 L 1416.371094 600.40625 L 1433.582031 600.40625 L 1433.582031 502.9375 L 1448.324219 502.9375 C 1456.332031 502.9375 1461.273438 504.132812 1465.363281 506.859375 C 1469.453125 509.753906 1472.007812 514.867188 1472.007812 520.320312 C 1472.007812 526.28125 1469.28125 531.734375 1464.851562 534.972656 C 1460.929688 537.699219 1455.308594 538.890625 1447.640625 538.890625 L 1445.269531 538.890625 L 1445.269531 553.90625 L 1477.632812 600.40625 L 1498.589844 600.40625 Z M 1463.488281 552.011719\"/><path fill=\"#FBB040\" d=\"M 771.929688 541.613281 C 771.929688 574.082031 745.605469 600.40625 713.136719 600.40625 C 680.664062 600.40625 654.34375 574.082031 654.34375 541.613281 C 654.34375 509.140625 680.664062 482.820312 713.136719 482.820312 C 745.605469 482.820312 771.929688 509.140625 771.929688 541.613281\"/></svg>";
var OPS={
 medica:{nome:'Visita Médica',app:'Minha Rota Médico',subs:[['bate','Bate rota'],['env','Envio de rotas'],['sol','Solicitações'],['jan','Janelas dos pacientes']]},
 enfermagem:{nome:'Enfermagem Visitadora',app:'Minha Rota Enfermeiro',subs:[['bate','Bate rota'],['env','Envio de rotas'],['sol','Solicitações'],['jan','Janelas dos pacientes']]},
 implantacao:{nome:'Implantação',app:'Minha Rota Enfermeiro Avaliador',subs:[['pedidos','Pedidos'],['sol','Solicitações'],['remarcadas','Remarcadas para amanhã'],['env','Envio de rotas']]}
};
var OPX={
 op:null, sub:null, q:'', cadTeam:'logistica', novoPedido:false,
 opsVisiveis:function(perfil){
   if(perfil==='adm_medico')return ['medica'];
   if(perfil==='adm_enfermagem')return ['enfermagem'];
   return ['medica','enfermagem','implantacao'];
 },
 /* entra numa operação/submenu devolvendo a aba real da Central que deve abrir */
 destino:function(op,sub){
   this.op=op;this.sub=sub;
   try{localStorage.setItem('lg-op',op);localStorage.setItem('lg-opsub',sub)}catch(e){}
   if(op==='implantacao')return 'opimp';
   if(sub==='bate')return 'opbate';
   return sub; /* env, sol, jan: telas reais existentes */
 },
 restaurar:function(perfil,tab){
   var vis=this.opsVisiveis(perfil),op=null,sub=null;
   try{op=localStorage.getItem('lg-op');sub=localStorage.getItem('lg-opsub')}catch(e){}
   if(!op||vis.indexOf(op)<0){op=vis[0];sub=OPS[op].subs[0][0]}
   if(tab==='opimp'){op='implantacao';sub=sub&&OPS.implantacao.subs.some(function(s){return s[0]===sub})?sub:'pedidos'}
   else if(tab==='opbate'){if(op==='implantacao')op=vis[0];sub='bate'}
   else if(['env','sol','jan'].indexOf(tab)>=0){if(op==='implantacao')op=vis[0];sub=tab}
   this.op=op;this.sub=sub;
 },
 sairOperacoes:function(){this.op=null;this.sub=null},
 emOperacoes:function(tab){return tab==='opimp'||tab==='opbate'||(!!this.op&&['env','sol','jan'].indexOf(tab)>=0)},
 /* cabeçalho: busca + logo Solar ao lado; operações abaixo da busca; submenus embaixo */
 cabecalho:function(perfil,tab){
   if(!this.emOperacoes(tab))return '';
   var vis=this.opsVisiveis(perfil),op=this.op||vis[0],subs=OPS[op].subs,self=this;
   var h='<div class="opcab"><div class="opbusca-linha"><form class="opbusca" data-opbusca="1" role="search">'
     +'<input type="search" id="opbusca" placeholder="Buscar paciente, profissional ou bairro…" aria-label="Buscar paciente, profissional ou bairro" value="'+esc(this.q)+'">'
     +'<button type="submit" class="btn wine sm">Buscar</button></form>'
     +'<div class="op-solar-wrap" aria-hidden="false">'+SOLAR+'</div></div>';
   h+='<nav class="opabas" role="tablist" aria-label="Operações">'+vis.map(function(k){
     return '<button type="button" role="tab" data-opnav="'+k+'" aria-selected="'+(k===op)+'" class="'+(k===op?'on':'')+'">'+OPS[k].nome+'</button>'}).join('')+'</nav>';
   h+='<nav class="opsubs" role="tablist" aria-label="Submenus de '+esc(OPS[op].nome)+'">'+subs.map(function(s){
     var ativa=s[0]===self.sub;
     return '<button type="button" role="tab" data-opsub="'+s[0]+'" data-op="'+op+'" aria-selected="'+ativa+'" class="'+(ativa?'on':'')+'">'+s[1]+'</button>'}).join('')+'</nav></div>';
   return h;
 },
 assinatura:function(){return '<div class="op-assinatura">'+SOLAR_BRANCA+'</div>'},
 avisoEtapa:function(etapa,texto){
   return '<div class="op-aviso" role="note"><b>Aguardando a etapa '+etapa+'.</b> '+texto+' Esta tela é só a estrutura do layout novo — nada aqui grava, envia ou altera a operação de hoje.</div>';
 },
 telaBateRota:function(){
   var op=OPS[this.op]||OPS.medica;
   return '<section class="op-tela"><h3>Bate rota · '+esc(op.nome)+'</h3>'
   +this.avisoEtapa(3,'O bate rota em lote (pacote do dia, conferência rota a rota contra o IW e “Devolver conferência completa”) entra na etapa 3, junto das Solicitações unificadas.')
   +'<div class="op-grade"><div class="op-cartao"><h4>Pacote do dia</h4><p>A Logística cria as rotas e envia o pacote completo de uma vez para o administrativo conferir.</p></div>'
   +'<div class="op-cartao"><h4>Conferência rota a rota</h4><p>O administrativo marca OK ou aponta a divergência em cada rota, sem corrigir ali.</p></div>'
   +'<div class="op-cartao"><h4>Devolução completa</h4><p>Tudo volta de uma vez; o envio ao aplicativo ('+esc(op.app)+') só libera nas rotas com OK.</p></div></div></section>';
 },
 telaImplantacao:function(){
   var sub=this.sub||'pedidos';
   var h='<section class="op-tela">';
   if(sub==='pedidos'){
     h+='<div class="op-tela-cab"><h3>Pedidos · Implantação</h3><button type="button" class="btn sun op-novo" data-opnovo="1">＋ Novo pedido</button></div>'
       +this.avisoEtapa(4,'A fila de pedidos, o cartão com prioridade/SLA e a criação da visita entram na etapa 4, junto do app Minha Rota Enfermeiro Avaliador. Os pedidos seguem chegando pelo WhatsApp, como hoje.');
     if(this.novoPedido){
       h+='<form class="op-form" data-opform="1"><h4>Novo pedido (formulário padrão — estrutura)</h4>'
         +'<label>Paciente<input name="paciente" disabled></label>'
         +'<label>ID IW<input name="id_iw" disabled></label>'
         +'<label>Endereço (hospital ou residência)<input name="endereco" disabled></label>'
         +'<label>Telefone<input name="telefone" disabled></label>'
         +'<label>Médico responsável<input name="medico" disabled></label>'
         +'<label>Tipo de visita<select disabled><option>Avaliação</option><option>Admissão</option><option>Avaliação + Admissão</option></select></label>'
         +'<label>Convênio<select disabled><option>Bradesco</option><option>Amil</option><option>Casse</option></select></label>'
         +'<fieldset disabled><legend>Local</legend><label class="op-ck"><input type="radio" name="local" disabled> Hospital</label><label class="op-ck"><input type="radio" name="local" disabled> Residência</label></fieldset>'
         +'<p class="op-nota">Campos desligados de propósito: o envio só liga na etapa 4, para nenhum pedido se perder numa tela que ainda não grava.</p>'
         +'<button type="button" class="btn ghost sm" data-opnovo="0">Fechar</button></form>';
     }
     h+='<div class="op-vazio">Nenhum pedido nesta fila ainda — ela nasce na etapa 4.</div>';
   }else if(sub==='sol'){
     h+='<h3>Solicitações · Implantação</h3>'+this.avisoEtapa(4,'As solicitações dos enfermeiros avaliadores (retirada de visita, remarcação) entram com o app do avaliador, na etapa 4, já no padrão unificado da etapa 3: pré-aprovação do administrativo, só o executável chega à Logística, recusa sempre com motivo.')
       +'<div class="op-vazio">Nenhuma solicitação aqui ainda.</div>';
   }else if(sub==='remarcadas'){
     h+='<h3>Remarcadas para amanhã · Implantação</h3>'+this.avisoEtapa(4,'A fila de remarcações para outro dia (que entra no roteamento do dia seguinte com a janela combinada) entra na etapa 4. Esta fila existe só na Implantação.')
       +'<div class="op-vazio">Nenhuma visita remarcada para amanhã.</div>';
   }else{
     h+='<h3>Envio de rotas · Implantação</h3>'+this.avisoEtapa(4,'O envio das rotas aos enfermeiros avaliadores (carro próprio, visto × confirmado, reenviar/lembrar) entra na etapa 4. Aprovar uma mudança nunca envia: o envio é sempre um botão separado, só para o que houver certeza.')
       +'<div class="op-vazio">Nenhuma rota de avaliador enviada ainda.</div>';
   }
   return h+'</section>';
 },
 /* banner honesto quando a tela real reaproveitada ainda não cobre a operação */
 bannerReal:function(tab){
   if(this.op==='enfermagem'&&tab==='env')
     return '<div class="op-aviso" role="note"><b>Envio de rotas da Enfermagem Visitadora:</b> a tela real de hoje cobre as rotas médicas. Ela continua aqui, funcionando como sempre, até o envio da enfermagem entrar numa etapa seguinte — nada foi removido.</div>';
   if(this.q&&tab==='sol')
     return '<div class="op-aviso" role="note">Busca por “<b>'+esc(this.q)+'</b>” nas Solicitações. <button type="button" class="lnk" data-oplimpa="1">Limpar busca</button></div>';
   return '';
 },
 /* ===== Cadastros: abas por equipe + caixinhas de permissão ===== */
 CAD:[
  ['logistica','Equipe de Logística','equ'],['adm-medica','Equipe Administrativa Médica','equ'],
  ['adm-enfermagem','Equipe Administrativa Enfermagem','equ'],['medicos','Médicos','med'],
  ['enfermeiros','Enfermeiros','enf'],['motoristas','Motoristas','sol'],
  ['terceirizados','Motoristas Terceirizados','terc'],
  ['adm-implantacao','Administrativo Implantação','proposta'],['avaliadores','Enfermeiros Avaliadores','proposta']
 ],
 PERMS:['Operações · Visita Médica','Operações · Enfermagem Visitadora','Operações · Implantação','Roteador','Localizações','Frota ao vivo','Plantões e ocorrências','Manutenção','Ticket Log e pedágios','Canal com a Logística','Conversas das rotas','Cadastros','Acesso dos motoristas','Enviar rotas','Aprovar solicitações'],
 PERM_PADRAO:{
  'logistica':null,
  'adm-medica':['Operações · Visita Médica','Frota ao vivo','Canal com a Logística'],
  'adm-enfermagem':['Operações · Enfermagem Visitadora','Frota ao vivo','Canal com a Logística'],
  'medicos':[],'enfermeiros':[],'motoristas':[],'terceirizados':[],
  'adm-implantacao':['Operações · Implantação'],'avaliadores':[]
 },
 cadAbas:function(){
   var atual=this.cadTeam;
   return '<nav class="opabas op-cad-abas" role="tablist" aria-label="Equipes dos cadastros">'+this.CAD.map(function(t){
     return '<button type="button" role="tab" data-opcad="'+t[0]+'" aria-selected="'+(t[0]===atual)+'" class="'+(t[0]===atual?'on':'')+'">'+t[1]+(t[2]==='proposta'?' <small>(proposta)</small>':'')+'</button>'}).join('')+'</nav>';
 },
 cadSecVisivel:function(k){
   var atual=this.cadTeam,t=this.CAD.filter(function(x){return x[0]===atual})[0];
   return !!t&&t[2]===k;
 },
 cadProposta:function(){
   var atual=this.cadTeam,t=this.CAD.filter(function(x){return x[0]===atual})[0];
   if(!t||t[2]!=='proposta')return '';
   return '<section class="op-tela"><h3>'+esc(t[1])+'</h3>'+this.avisoEtapa(4,'Esta aba é proposta aguardando a decisão do Lucas e nasce com a Implantação, na etapa 4. Ninguém é cadastrado aqui ainda.')+'</section>';
 },
 permBox:function(){
   var padrao=this.PERM_PADRAO[this.cadTeam],todas=padrao===null;
   var h='<section class="op-perm"><h4>Permissões desta equipe</h4>'
     +'<p class="op-nota">Caixinhas de quem pode ver o quê, por menu e ação sensível. <b>Aguardando a etapa seguinte (servidor):</b> por enquanto elas mostram o padrão atual de cada perfil e ficam desligadas — quem manda hoje continua sendo o perfil de acesso de cada pessoa, conferido também no servidor.</p><div class="op-perm-grade">';
   h+=this.PERMS.map(function(p){
     var on=todas||(padrao&&padrao.indexOf(p)>=0);
     return '<label class="op-ck"><input type="checkbox" disabled'+(on?' checked':'')+'> '+esc(p)+'</label>'}).join('');
   return h+'</div></section>';
 }
};
/* PWA instalável da Central: guarda o convite do navegador e mostra o botão no menu */
var deferred=null;
window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();deferred=e;var b=document.getElementById('op-instalar');if(b)b.hidden=false});
window.addEventListener('appinstalled',function(){deferred=null;var b=document.getElementById('op-instalar');if(b)b.hidden=true});
OPX.botaoInstalar=function(){return '<button type="button" id="op-instalar" class="op-instalar" data-opinstalar="1"'+(deferred?'':' hidden')+'>📲 Instalar a Central neste aparelho</button>'};
OPX.instalar=function(){if(!deferred)return;deferred.prompt();deferred.userChoice.then(function(){deferred=null})};
window.OPX=OPX;
})();
