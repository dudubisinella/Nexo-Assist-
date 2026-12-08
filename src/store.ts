import Database from 'better-sqlite3';
import {deadline} from './policy.js';
import type {User,Ticket,TicketDraft,Conversation,Trace} from './types.js';
const db=new Database(process.env.DATABASE_PATH||'./nexo.db');
db.pragma('journal_mode=WAL');
db.pragma('foreign_keys=ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,role TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS articles(id INTEGER PRIMARY KEY,title TEXT NOT NULL,content TEXT NOT NULL,keywords TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY,code TEXT UNIQUE,owner_id INTEGER NOT NULL REFERENCES users(id),title TEXT NOT NULL,description TEXT NOT NULL,kind TEXT NOT NULL,category TEXT NOT NULL,priority TEXT NOT NULL,affected TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,due_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS conversations(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),state TEXT NOT NULL DEFAULT 'agent',summary TEXT NOT NULL DEFAULT '',draft_json TEXT,message_count INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,conversation_id INTEGER NOT NULL REFERENCES conversations(id),role TEXT NOT NULL,content TEXT NOT NULL,trace_json TEXT,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS tickets_owner ON tickets(owner_id);
CREATE INDEX IF NOT EXISTS conversations_owner ON conversations(user_id);
`);
db.pragma('busy_timeout=5000');
const columns = db.pragma('table_info(conversations)') as {name: string}[];
if (!columns.some(column => column.name === 'analyst_id')) {
 db.exec('ALTER TABLE conversations ADD COLUMN analyst_id INTEGER REFERENCES users(id)');
}
const now=()=>new Date().toISOString();
if((db.prepare('SELECT COUNT(*) AS n FROM users').get() as {n:number}).n===0){
 const user=db.prepare('INSERT INTO users(name,email,role) VALUES(?,?,?)');
 [['Ana Silva','ana@nexo.com.br','employee'],['Bruno Costa','bruno@nexo.com.br','employee'],['Carla Oliveira','carla@nexo.com.br','employee'],['Marcos Almeida','marcos@nexo.com.br','analyst']].forEach(row=>user.run(...row));
 const article=db.prepare('INSERT INTO articles(title,content,keywords) VALUES(?,?,?)');
 [
 ['VPN erro 809','No Windows 10, reinstale o cliente VPN pelo portal de softwares e reinicie. No Windows 11, abra um chamado.','vpn erro 809 windows'],
 ['Horário do service desk','Atendimento de segunda a sexta das 8h às 18h. Plantão para incidentes críticos 24 horas.','horario atendimento plantao'],
 ['Redefinir senha','Acesse o portal e escolha Esqueci minha senha. Para conta bloqueada, abra um chamado.','senha redefinir login bloqueada'],
 ['Problemas no Outlook','Verifique internet, reinicie o Outlook e teste o webmail. Se continuar, abra um incidente.','outlook email sincronizacao'],
 ['Wi-Fi corporativo','Conecte à rede Nexo-Corp. Esqueça a rede e conecte novamente.','wifi internet rede'],
 ['Solicitação de software','Informe o nome do software, a justificativa e quem será beneficiado.','software instalar aplicativo'],
 ['Monitor adicional','Informe a necessidade e a pessoa afetada para solicitar monitor de trabalho.','monitor hardware equipamento'],
 ['Notebook lento','Reinicie o notebook, confira as atualizações e o espaço em disco.','notebook computador lento']
 ].forEach(row=>article.run(...row));
}
if((db.prepare('SELECT COUNT(*) AS n FROM tickets').get() as {n:number}).n===0){
 const add=db.prepare('INSERT INTO tickets(code,owner_id,title,description,kind,category,priority,affected,status,created_at,updated_at,due_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
 const old=(days:number)=>new Date(Date.now()-days*86400000).toISOString();
 add.run('INC-20311',1,'Notebook lento após atualização do Windows','Após atualização, o notebook está lento','INC','Hardware','Média','Somente eu','Aguardando analista',old(9),old(6),old(3));
 add.run('REQ-10442',1,'Segundo monitor para home office','Preciso de monitor adicional','REQ','Hardware','Baixa','Somente eu','Aprovado',old(10),old(7),old(2));
 add.run('INC-20150',1,'Senha do SAP bloqueada','Minha senha do SAP foi bloqueada','INC','Acesso','Média','Somente eu','Resolvido',old(5),old(4),old(1));
 add.run('INC-20401',2,'VPN sem conexão','A VPN apresenta erro 809','INC','Rede e VPN','Alta','Somente eu','Aberto',old(2),old(1),old(1));
 add.run('REQ-10511',3,'Instalação de software','Solicito instalação do editor de PDF','REQ','Software','Baixa','Somente eu','Aberto',old(1),old(1),old(-4));
}
type StoredConversation=Omit<Conversation,'draft'>&{draft_json:string|null};
export const store={
 atomic:<T>(operation:()=>T):T=>db.transaction(operation).immediate(),
 users:()=>db.prepare('SELECT * FROM users ORDER BY name').all() as User[],
 user:(id:number)=>db.prepare('SELECT * FROM users WHERE id=?').get(id) as User|undefined,
 email:(email:string)=>db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(email) as User|undefined,
 tickets:(owner:number)=>db.prepare('SELECT * FROM tickets WHERE owner_id=? ORDER BY updated_at DESC').all(owner) as Ticket[],
 ticket:(id:number,owner:number)=>db.prepare('SELECT * FROM tickets WHERE id=? AND owner_id=?').get(id,owner) as Ticket|undefined,
 ticketCode:(code:string,owner:number)=>db.prepare('SELECT * FROM tickets WHERE code=? AND owner_id=?').get(code,owner) as Ticket|undefined,
 insertTicket:(owner:number,draft:TicketDraft):Ticket=>db.transaction(()=>{
  const at=now(),due=deadline(new Date(at),draft.priority).toISOString();
  const result=db.prepare('INSERT INTO tickets(owner_id,title,description,kind,category,priority,affected,status,created_at,updated_at,due_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(owner,draft.title,draft.description,draft.kind,draft.category,draft.priority,draft.affected,'Aberto',at,at,due);
  const id=Number(result.lastInsertRowid),code=`${draft.kind}-${id+20000}`;
  db.prepare('UPDATE tickets SET code=? WHERE id=?').run(code,id);
  return store.ticket(id,owner)!;
 })(),
 updateTicket:(t:Ticket,detail:string,reopen=false):Ticket=>{
  const at=now(),due=deadline(new Date(at),t.priority).toISOString();
  db.prepare('UPDATE tickets SET description=?,status=?,updated_at=?,due_at=? WHERE id=? AND owner_id=?').run(t.description+'\n\nAtualização: '+detail,reopen?'Reaberto':t.status,at,due,t.id,t.owner_id);
  return store.ticket(t.id,t.owner_id)!;
 },
 articles:()=>db.prepare('SELECT * FROM articles').all() as {title:string;content:string;keywords:string}[],
 conversation:(id:number,owner:number):Conversation|undefined=>{
  const row=db.prepare('SELECT * FROM conversations WHERE id=? AND user_id=?').get(id,owner) as StoredConversation|undefined;
  if (!row) return undefined;
  const {draft_json,...conversation}=row;
  return {...conversation,draft:draft_json?JSON.parse(draft_json) as TicketDraft:null};
 },
 active:(owner:number)=>{
  const row=db.prepare("SELECT id FROM conversations WHERE user_id=? AND state!='closed' ORDER BY CASE state WHEN 'analyst' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END,updated_at DESC,id DESC LIMIT 1").get(owner) as {id:number}|undefined;
  return row?store.conversation(row.id,owner):undefined;
 },
 newConversation:(owner:number)=>{
  const result=db.prepare('INSERT INTO conversations(user_id,state,updated_at) VALUES(?,?,?)').run(owner,'agent',now());
  return store.conversation(Number(result.lastInsertRowid),owner)!;
 },
 change:(id:number,patch:{state?:string;draft?:TicketDraft|null;summary?:string;analyst_id?:number|null})=>{
  const fields=['updated_at=?'],values:unknown[]=[now()];
  if(patch.state!==undefined){fields.push('state=?');values.push(patch.state)}
  if(patch.draft!==undefined){fields.push('draft_json=?');values.push(patch.draft?JSON.stringify(patch.draft):null)}
  if(patch.summary!==undefined){fields.push('summary=?');values.push(patch.summary)}
  if(patch.analyst_id!==undefined){fields.push('analyst_id=?');values.push(patch.analyst_id)}
  db.prepare(`UPDATE conversations SET ${fields.join(',')} WHERE id=?`).run(...values,id);
 },
 messages:(id:number)=>{
  const rows=db.prepare('SELECT * FROM messages WHERE conversation_id=? ORDER BY id').all(id) as {id:number;conversation_id:number;role:string;content:string;trace_json:string|null;created_at:string}[];
  return rows.map(({trace_json,...rest})=>({...rest,trace:trace_json?JSON.parse(trace_json) as Trace:null}));
 },
 message:(id:number,role:string,content:string,trace?:Trace)=>{
  db.prepare('INSERT INTO messages(conversation_id,role,content,trace_json,created_at) VALUES(?,?,?,?,?)').run(id,role,content,trace?JSON.stringify(trace):null,now());
  if(role==='user')db.prepare('UPDATE conversations SET message_count=message_count+1,updated_at=? WHERE id=?').run(now(),id);
  return store.messages(id).at(-1);
 },
 reviseMessage:(id:number,content:string,trace:Trace)=>db.prepare('UPDATE messages SET content=?,trace_json=? WHERE id=?').run(content,JSON.stringify(trace),id),
 queue:()=>db.prepare(`SELECT c.id,c.state,c.summary,c.updated_at,c.analyst_id,u.name,u.email,
  (SELECT content FROM messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1) AS latest,
  (SELECT group_concat(code,' ') FROM tickets WHERE owner_id=u.id) AS codes
  FROM conversations c JOIN users u ON u.id=c.user_id WHERE c.state != 'closed'
  ORDER BY c.updated_at DESC,c.id DESC`).all(),
 analyst:(id:number)=>{
  const row=db.prepare('SELECT c.*,u.name,u.email FROM conversations c JOIN users u ON u.id=c.user_id WHERE c.id=?').get(id) as (StoredConversation & {name:string;email:string})|undefined;
  if (!row) return undefined;
  const {draft_json: _draft,...conversation}=row;
  return {...conversation,messages:store.messages(id),tickets:store.tickets(row.user_id)};
 }
};
