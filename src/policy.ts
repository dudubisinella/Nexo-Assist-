import type { Category, Priority, Kind } from './types.js';
export function deadline(start: Date, priority: Priority): Date {
 if(priority==='Crítica') return new Date(start.getTime()+3600000);
 let minutes=priority==='Alta'?240:priority==='Média'?1800:3000;
 const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',weekday:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 let at=start.getTime();
 let remaining=minutes*60000;
 while(remaining>0){
  const parts=Object.fromEntries(clock.formatToParts(at).map(part=>[part.type,part.value]));
  const elapsed=(Number(parts.hour)*3600+Number(parts.minute)*60+Number(parts.second))*1000+((at%1000+1000)%1000);
  const opening=8*3600000, closing=18*3600000;
  if(parts.weekday==='Sat'||parts.weekday==='Sun'||elapsed>=closing){
   at+=24*3600000-elapsed+opening;
  }else if(elapsed<opening){
   at+=opening-elapsed;
  }else{
   const used=Math.min(remaining,closing-elapsed);
   at+=used;
   remaining-=used;
  }
 }
 return new Date(at);
}
export function normalize(s:string){return s.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim()}
export function classify(text:string):{kind:Kind;category:Category;priority:Priority;affected:string}{
 const s=normalize(text), broken=/erro|falha|nao funciona|nao conecta|parou|bloquead|fora do ar/.test(s);
 const kind:Kind=/preciso|solicito|quero|instalar|novo monitor|permissao/.test(s)&&!broken?'REQ':'INC';
 const category:Category=/vpn|rede|internet|wi.?fi/.test(s)?'Rede e VPN':/monitor|notebook|teclado|mouse|computador|impressora/.test(s)?'Hardware':/email|outlook/.test(s)?'E-mail':/senha|login|acesso|permissao/.test(s)?'Acesso':/software|sistema|aplicativo|sap|instalar/.test(s)?'Software':'Outros';
 const company=/toda a empresa|empresa inteira|todos os funcionarios/.test(s), team=company||/equipe|setor|departamento|todos/.test(s), blocked=/parou|nao consigo trabalhar|impede|sem acesso|bloquead|nao funciona|nao conecta|fora do ar/.test(s);
 const priority:Priority=team&&blocked?'Crítica':blocked||/hoje|reuniao|urgente|prazo/.test(s)?'Alta':kind==='REQ'?'Baixa':'Média';
 return {kind,category,priority,affected:company?'Toda a empresa':team?'Equipe':'Somente eu'};
}
export function duplicate(a:string,b:string){
 const stop=new Set(['que','com','para','por','uma','meu','minha','nao','funciona','problema','preciso']);
 const terms=(s:string)=>new Set(normalize(s).split(' ').filter(w=>w.length>2&&!stop.has(w)));
 const x=terms(a),y=terms(b),overlap=[...x].filter(w=>y.has(w)).length;
 return overlap>=2&&overlap/Math.max(1,Math.min(x.size,y.size))>=.6;
}
