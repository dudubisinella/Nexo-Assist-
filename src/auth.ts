import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
const secret=process.env.SESSION_SECRET ?? (()=>{
 if(process.env.NODE_ENV==='production')throw new Error('SESSION_SECRET obrigatório em produção');
 console.warn('[auth] SESSION_SECRET ausente; sessões expiram após reinício');
 return randomBytes(32).toString('hex');
})();
const sign=(payload:string)=>createHmac('sha256',secret).update(payload).digest('base64url');
export function issueSession(userId:number):string{
 const payload=Buffer.from(JSON.stringify({sub:userId,exp:Date.now()+8*3600000})).toString('base64url');
 return payload+'.'+sign(payload);
}
export function verifySession(cookieHeader:string|undefined):number|undefined{
 const cookie=cookieHeader?.split(';').map(v=>v.trim()).find(v=>v.startsWith('nexo_session='))?.slice('nexo_session='.length);
 if(!cookie)return undefined;
 const [body,signature,...extra]=cookie.split('.');
 if(!body||!signature||extra.length)return undefined;
 const a=Buffer.from(signature),b=Buffer.from(sign(body));
 if(a.length!==b.length||!timingSafeEqual(a,b))return undefined;
 try{
  const parsed=JSON.parse(Buffer.from(body,'base64url').toString()) as {sub?:unknown;exp?:unknown};
  return Number.isInteger(parsed.sub)&&typeof parsed.exp==='number'&&parsed.exp>Date.now()?Number(parsed.sub):undefined;
 }catch{return undefined}
}
export function sessionCookie(token:string,maxAge=28800){
 return 'nexo_session='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+maxAge+(process.env.NODE_ENV==='production'?'; Secure':'');
}
