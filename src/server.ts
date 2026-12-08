import 'dotenv/config';
import express,{type Request,type Response,type NextFunction} from 'express';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {z} from 'zod';
import {store} from './store.js';
import {classify,duplicate} from './policy.js';
import {decide} from './agent.js';
import {enhanceKnowledge} from './mastra.js';
import {issueSession,verifySession,sessionCookie} from './auth.js';
const app=express();app.disable('x-powered-by');app.use((_req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');next()});app.use(express.json({limit:'16kb'}));
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const ui=path.join(root,'dist-ui');
app.use(express.static(existsSync(path.join(ui,'index.html'))?ui:path.join(root,'public')));
function user(req:Request,role:'employee'|'analyst'='employee'){
 const u=store.user(verifySession(req.headers.cookie) ?? -1);
 if(!u||u.role!==role)throw Object.assign(new Error('Acesso não autorizado'),{status:401});
 return u;
}
function wrap(fn:(req:Request,res:Response)=>void|Promise<void>){return(req:Request,res:Response,next:NextFunction)=>{Promise.resolve().then(()=>fn(req,res)).catch(next)}}
app.post('/api/login',wrap((req,res)=>{
 const input=z.object({email:z.string().email(),password:z.string().min(1)}).parse(req.body);
 const found=store.email(input.email);if(!found)throw Object.assign(new Error('Funcionário não encontrado'),{status:401});res.setHeader('Set-Cookie',sessionCookie(issueSession(found.id)));res.json(found);
}));
app.get('/api/session',wrap((req,res)=>{
 const found=store.user(verifySession(req.headers.cookie)??-1);
 if(!found){res.status(401).json({error:'Sessão expirada'});return;}
 res.json(found);
}));
app.post('/api/logout',wrap((_req,res)=>{res.setHeader('Set-Cookie','nexo_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');res.json({ok:true})}));
app.get('/api/tickets',wrap((req,res)=>{const u=user(req);res.json(store.tickets(u.id))}));
app.get('/api/conversations/current',wrap((req,res)=>{
 const u=user(req),c=store.active(u.id)??store.newConversation(u.id);
 res.json({conversation:c,messages:store.messages(c.id)});
}));
app.post('/api/conversations',wrap((req,res)=>{const u=user(req);res.status(201).json(store.newConversation(u.id))}));
app.patch('/api/conversations/:id/draft',wrap((req,res)=>{
 const u=user(req),id=z.coerce.number().int().positive().parse(req.params.id),c=store.conversation(id,u.id);
 if(!c||c.state!=='agent'||!c.draft)throw Object.assign(new Error('Rascunho indisponível'),{status:409});
 const {title,description}=z.object({title:z.string().trim().min(3).max(100),description:z.string().trim().min(12).max(2000)}).parse(req.body);
 const classification=classify(title+' '+description);
 const existing=store.tickets(u.id).find(t=>!['Resolvido','Fechado'].includes(t.status)&&t.category===classification.category&&duplicate(title+' '+description,t.title+' '+t.description));
 const recent=store.tickets(u.id).find(t=>t.status==='Resolvido'&&Date.now()-Date.parse(t.updated_at)<=7*86400000&&t.category===classification.category&&duplicate(title+' '+description,t.title+' '+t.description));
 const draft=c.draft.duplicate_id||c.draft.reopen_id?{...c.draft,title,description}:{title,description,...classification,...(existing?{duplicate_id:existing.id}:recent?{reopen_id:recent.id}:{})};
 store.change(id,{draft});
 store.message(id,'agent','Rascunho editado. Revise os dados antes de confirmar.',{intent:'draft_edit',actions:['validar dados','revisar classificação','preservar confirmação'],reason:'Nenhum chamado foi gravado.',confidence:1});
 res.json(store.conversation(id,u.id));
}));
app.post('/api/conversations/:id/messages',wrap(async(req,res)=>{
 const u=user(req),id=z.coerce.number().int().positive().parse(req.params.id);
 const {content}=z.object({content:z.string().trim().min(1).max(2000)}).parse(req.body);
 const c=store.conversation(id,u.id);
 if(!c)throw Object.assign(new Error('Conversa não encontrada'),{status:404});
 if(c.state==='analyst'||c.state==='waiting'){const message=store.message(id,'user',content);res.json({message,conversation:store.conversation(id,u.id)});return;}
 if(c.state!=='agent')throw Object.assign(new Error('Agent pausado'),{status:409});
 if(c.message_count>=30)throw Object.assign(new Error('Limite de 30 mensagens atingido'),{status:429});
 store.message(id,'user',content);const result=await enhanceKnowledge(content,decide(content,c));
 store.change(id,{...(result.draft!==undefined?{draft:result.draft}:{}),...(result.transfer?{state:'waiting',summary:content.slice(0,300)}:{})});
 const message=store.message(id,'agent',result.text,result.trace);
 res.json({message,conversation:store.conversation(id,u.id)});
}));
app.get('/api/analyst/queue',wrap((req,res)=>{user(req,'analyst');res.json(store.queue())}));
app.get('/api/analyst/conversations/:id',wrap((req,res)=>{
 user(req,'analyst');const c=store.analyst(Number(req.params.id));
 if(!c)throw Object.assign(new Error('Conversa não encontrada'),{status:404});
 res.json(c);
}));
app.post('/api/analyst/conversations/:id/state',wrap((req,res)=>{
 user(req,'analyst');const id=z.coerce.number().int().positive().parse(req.params.id);
 const {state}=z.object({state:z.enum(['analyst','agent','closed'])}).parse(req.body),c=store.analyst(id);
 if(!c)throw Object.assign(new Error('Conversa não encontrada'),{status:404});
 if(!((c.state==='waiting'&&state==='analyst')||(c.state==='analyst'&&(state==='agent'||state==='closed'))))throw Object.assign(new Error('Transição inválida'),{status:409});
 store.change(id,{state});store.message(id,'analyst',state==='analyst'?'Analista assumiu o atendimento.':state==='agent'?'Atendimento devolvido ao Nexo Assist.':'Atendimento encerrado.');
 res.json({ok:true,state});
}));
app.post('/api/analyst/conversations/:id/messages',wrap((req,res)=>{
 user(req,'analyst');const id=z.coerce.number().int().positive().parse(req.params.id),c=store.analyst(id);
 if(!c||c.state!=='analyst')throw Object.assign(new Error('Atendimento indisponível'),{status:409});
 const {content}=z.object({content:z.string().trim().min(1).max(2000)}).parse(req.body);
 res.json(store.message(id,'analyst',content));
}));
app.use((error:unknown,_req:Request,res:Response,_next:NextFunction)=>{
 if(error instanceof z.ZodError){res.status(400).json({error:'Dados inválidos',details:error.issues});return}
 const e=error as {status?:number;message?:string};
 res.status(e.status??500).json({error:e.status?e.message:'Erro interno da aplicação'});
});
const port=Number(process.env.PORT??3000);app.listen(port,()=>console.log('Nexo Assist: http://localhost:'+port));
