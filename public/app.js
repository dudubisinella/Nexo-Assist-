const $=selector=>document.querySelector(selector);
let user=null,conv=null,chosen=null,sending=false;
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function api(url,options={}){
 const res=await fetch('/api'+url,{...options,credentials:'same-origin',headers:{'Content-Type':'application/json',...options.headers}});
 const body=await res.json();if(!res.ok)throw Error(body.error||'Erro de rede');return body;
}
const fail=e=>alert(e.message||String(e));
function show(view){
 ['chat','tickets','analyst'].forEach(id=>{$('#'+id).classList.toggle('hidden',id!==view);document.querySelector('[data-view="'+id+'"]').classList.toggle('active',id===view)});
 $('#page-title').textContent={chat:'Assistente de TI',tickets:'Meus chamados',analyst:'Console do analista'}[view];
 if(view==='tickets')loadTickets();if(view==='analyst')loadQueue();
}
$('#login-form').addEventListener('submit',async e=>{
 e.preventDefault();$('#login-error').textContent='';
 try{
  user=await api('/login',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});
  $('#login').classList.add('hidden');$('#layout').classList.remove('hidden');$('#user-name').textContent=user.name;
  document.querySelector('[data-view="analyst"]').classList.toggle('hidden',user.role!=='analyst');
  document.querySelector('[data-view="tickets"]').classList.toggle('hidden',user.role==='analyst');
  document.querySelector('[data-view="chat"]').classList.toggle('hidden',user.role==='analyst');
  show(user.role==='analyst'?'analyst':'chat');if(user.role!=='analyst')await loadConversation();
 }catch(error){$('#login-error').textContent=error.message}
});
$('#logout').onclick=async()=>{try{await api('/logout',{method:'POST'})}finally{user=null;conv=null;$('#layout').classList.add('hidden');$('#login').classList.remove('hidden')}};
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>show(b.dataset.view));
async function loadConversation(){try{
 const data=await api('/conversations/current');conv=data.conversation;render(data.messages);
}catch(error){fail(error)}}
function render(messages){
 let html='';
 if(!messages.length)html='<div class="welcome"><div class="assistant-badge">✳</div><h2>Olá! Como posso ajudar hoje?</h2><p>Sou o Nexo Assist. Posso esclarecer dúvidas, consultar chamados e abrir solicitações de TI.</p><div class="suggestions"><button data-prompt="Quero consultar meus chamados">Consultar chamados</button><button data-prompt="Como redefinir minha senha?">Redefinir senha</button><button data-prompt="Preciso de um novo monitor para meu trabalho">Solicitar monitor</button></div></div>';
 for(const m of messages){
  const t=m.trace;
  const trace=t?'<details class="trace"><summary>✧ '+escape(t.actions.join(' · '))+' — Ver decisão</summary><div class="trace-body"><b>Intenção:</b> '+escape(t.intent)+'<br><b>Confiança:</b> '+Math.round(t.confidence*100)+'%<br><b>Justificativa:</b> '+escape(t.reason)+'<br><b>Detalhes:</b> '+escape(JSON.stringify(t.details||{}))+'</div></details>':'';
  html+='<div class="line '+escape(m.role)+'"><div class="bubble">'+trace+escape(m.content)+'</div></div>';
 }
 $('#messages').innerHTML=html;
 $('#messages').querySelectorAll('[data-prompt]').forEach(b=>b.onclick=()=>send(b.dataset.prompt));
 $('#messages').scrollTop=$('#messages').scrollHeight;
 const paused=conv?.state!=='agent'||conv?.message_count>=30;
 $('#prompt').disabled=paused;$('#send').disabled=paused;
 $('#prompt').placeholder=paused?'O agent está pausado ou o limite de sessão foi atingido':'Descreva sua dúvida ou problema de TI...';
 $('#counter').textContent=(conv?.message_count||0)+' / 30 mensagens';
}
async function send(custom){
 const input=$('#prompt'),content=(custom??input.value).trim();
 if(!content||sending||conv?.state!=='agent')return;
 sending=true;$('#send').disabled=true;input.value='';
 try{await api('/conversations/'+conv.id+'/messages',{method:'POST',body:JSON.stringify({content})});await loadConversation()}
 catch(error){input.value=content;fail(error)}
 finally{sending=false;if(conv?.state==='agent'&&conv?.message_count<30)$('#send').disabled=false}
}
$('#send').onclick=()=>send();
$('#prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send()}};
$('#new-chat').onclick=async()=>{try{conv=await api('/conversations',{method:'POST'});render([])}catch(error){fail(error)}};
async function loadTickets(){try{
 const tickets=await api('/tickets');
 $('#ticket-list').innerHTML=tickets.length?tickets.map(t=>{
  const late=!['Resolvido','Fechado'].includes(t.status)&&Date.parse(t.due_at)<Date.now();
  return '<div class="ticket"><small>'+escape(t.code)+' · '+escape(t.kind)+' · '+escape(t.category)+'</small><h3>'+escape(t.title)+'</h3><span class="status '+(late?'late':'')+'">'+escape(t.status)+(late?' · VENCIDO':'')+'</span><p>Prioridade '+escape(t.priority)+' · Prazo '+new Date(t.due_at).toLocaleString('pt-BR')+'</p></div>';
 }).join(''):'<p>Nenhum chamado cadastrado.</p>';
}catch(error){fail(error)}}
async function loadQueue(){try{
 const queue=await api('/analyst/queue');
 $('#queue').innerHTML=queue.length?queue.map(c=>'<button class="queue-item" data-id="'+c.id+'"><b>'+escape(c.name)+'</b><small>'+escape(c.state)+' · '+new Date(c.updated_at).toLocaleString('pt-BR')+'</small></button>').join(''):'Nenhuma conversa aguardando.';
 $('#queue').querySelectorAll('[data-id]').forEach(b=>b.onclick=()=>openAnalyst(Number(b.dataset.id)));
 if(chosen&&queue.some(c=>c.id===chosen))await openAnalyst(chosen);
}catch(error){fail(error)}}
async function openAnalyst(id){try{
 chosen=id;const c=await api('/analyst/conversations/'+id);
 const buttons=c.state==='waiting'?'<button data-state="analyst">Assumir conversa</button>':c.state==='analyst'?'<button data-state="agent">Devolver ao agent</button><button data-state="closed">Encerrar</button>':'';
 $('#analyst-details').innerHTML='<h3>'+escape(c.name)+'</h3><p>'+escape(c.email)+' · '+escape(c.summary)+'</p><div class="analyst-buttons">'+buttons+'</div><h4>Histórico</h4>'+c.messages.map(m=>'<div class="analyst-msg"><small>'+escape(m.role)+' · '+new Date(m.created_at).toLocaleString('pt-BR')+'</small><div>'+escape(m.content)+'</div></div>').join('')+'<h4>Chamados</h4>'+(c.tickets.map(t=>'<p>'+escape(t.code)+' · '+escape(t.title)+'</p>').join('')||'Nenhum chamado')+(c.state==='analyst'?'<div class="analyst-send"><input id="analyst-text" placeholder="Resposta ao funcionário"><button id="analyst-send">Enviar</button></div>':'');
 $('#analyst-details').querySelectorAll('[data-state]').forEach(b=>b.onclick=async()=>{try{
  await api('/analyst/conversations/'+id+'/state',{method:'POST',body:JSON.stringify({state:b.dataset.state})});
  if(b.dataset.state!=='analyst')chosen=null;
  await loadQueue();
  if(!chosen)$('#analyst-details').textContent='Selecione outra conversa para visualizar.';
 }catch(error){fail(error)}});
 if($('#analyst-send'))$('#analyst-send').onclick=async()=>{const input=$('#analyst-text');if(!input.value.trim())return;try{
  await api('/analyst/conversations/'+id+'/messages',{method:'POST',body:JSON.stringify({content:input.value})});
  await openAnalyst(id);
 }catch(error){fail(error)}};
}catch(error){fail(error)}}
