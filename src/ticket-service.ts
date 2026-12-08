import {store} from './store.js';
import type {Ticket,TicketDraft} from './types.js';

export class LegacyUnavailable extends Error {
 constructor(){super('Serviço de chamados temporariamente indisponível');}
}
let unavailableUntil=0;
function check(){
 const rate=Number(process.env.LEGACY_FAILURE_RATE??0);
 if(Date.now()<unavailableUntil)throw new LegacyUnavailable();
 if(Number.isFinite(rate)&&rate>0&&Math.random()<Math.min(rate,1)){
  unavailableUntil=Date.now()+3000;
  throw new LegacyUnavailable();
 }
}
export const ticketService={
 list(owner:number){check();return store.tickets(owner)},
 get(id:number,owner:number){check();return store.ticket(id,owner)},
 byCode(code:string,owner:number){check();return store.ticketCode(code,owner)},
 create(owner:number,draft:TicketDraft){check();return store.insertTicket(owner,draft)},
 update(ticket:Ticket,detail:string,reopen=false){check();return store.updateTicket(ticket,detail,reopen)}
};
