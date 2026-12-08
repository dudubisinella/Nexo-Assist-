import type { Category, Priority, Kind } from './types.js';
export function deadline(start: Date, priority: Priority): Date {
 if(priority==='Crítica') return new Date(start.getTime()+3600000);
 let minutes=priority==='Alta'?240:priority==='Média'?1800:3000;
 const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',weekday:'short',hour:'2-digit',hourCycle:'h23'});
 const d=new Date(start);
 while(minutes>0){d.setMinutes(d.getMinutes()+1);const parts=clock.formatToParts(d),weekday=parts.find(p=>p.type==='weekday')?.value,hour=Number(parts.find(p=>p.type==='hour')?.value);
  if(weekday!=='Sat'&&weekday!=='Sun'&&hour>=8&&hour<18)minutes--;}
 return d;
}
export function normalize(s:string){return s.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim()}
export function classify(text:string):{kind:Kind;category:Category;priority:Priority;affected:string}{
 const s=normalize(text), broken=/erro|falha|nao funciona|parou|bloquead|fora do ar/.test(s);
 const kind:Kind=/preciso|solicito|quero|instalar|novo monitor|permissao/.test(s)&&!broken?'REQ':'INC';
 const category:Category=/vpn|rede|internet|wi.?fi/.test(s)?'Rede e VPN':/monitor|notebook|teclado|mouse|computador|impressora/.test(s)?'Hardware':/email|outlook/.test(s)?'E-mail':/senha|login|acesso|permissao/.test(s)?'Acesso':/software|sistema|aplicativo|sap|instalar/.test(s)?'Software':'Outros';
 const team=/equipe|setor|departamento|todos|empresa/.test(s), blocked=/parou|nao consigo trabalhar|impede|sem acesso|bloquead|nao funciona|fora do ar/.test(s);
 const priority:Priority=team&&blocked?'Crítica':blocked||/hoje|reuniao|urgente|prazo/.test(s)?'Alta':kind==='REQ'?'Baixa':'Média';
 return {kind,category,priority,affected:team?'Equipe':'Somente eu'};
}
export function duplicate(a:string,b:string){
 const stop=new Set(['que','com','para','por','uma','meu','minha','nao','funciona','problema','preciso']);
 const terms=(s:string)=>new Set(normalize(s).split(' ').filter(w=>w.length>2&&!stop.has(w)));
 const x=terms(a),y=terms(b),overlap=[...x].filter(w=>y.has(w)).length;
 return overlap>=2&&overlap/Math.max(1,Math.min(x.size,y.size))>=.6;
}
