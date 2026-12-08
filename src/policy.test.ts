import {describe,it,expect} from 'vitest';
import {deadline,classify,duplicate} from './policy.js';
describe('service desk rules',()=>{
 it('classifica requisição de hardware',()=>expect(classify('Preciso de um novo monitor')).toMatchObject({kind:'REQ',category:'Hardware',priority:'Baixa'}));
 it('prioriza incidente de equipe',()=>expect(classify('A rede parou para toda a equipe').priority).toBe('Crítica'));
 it('calcula SLA crítico',()=>expect(deadline(new Date('2026-12-07T10:00:00Z'),'Crítica').toISOString()).toBe('2026-12-07T11:00:00.000Z'));
 it('identifica problema semelhante',()=>expect(duplicate('Notebook lento após atualização','Meu notebook muito lento após atualização')).toBe(true));
});

it('conta as quatro horas úteis a partir da abertura e atravessa o fim de semana', () => {
 expect(deadline(new Date('2026-12-11T19:00:00.000Z'), 'Alta').toISOString())
  .toBe('2026-12-14T13:00:00.000Z');
 expect(deadline(new Date('2026-12-12T12:02:10.000Z'), 'Alta').toISOString())
  .toBe('2026-12-14T15:00:00.000Z');
});
it('inclui o minuto que termina no fechamento e mantém a precisão do relógio', () => {
 expect(deadline(new Date('2026-12-08T17:00:00.000Z'), 'Alta').toISOString())
  .toBe('2026-12-08T21:00:00.000Z');
 expect(deadline(new Date('2026-12-08T17:00:00.001Z'), 'Alta').toISOString())
  .toBe('2026-12-09T11:00:00.001Z');
});
