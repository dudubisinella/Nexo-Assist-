import {describe,it,expect} from 'vitest';
import {deadline,classify,duplicate} from './policy.js';
describe('service desk rules',()=>{
 it('classifica requisição de hardware',()=>expect(classify('Preciso de um novo monitor')).toMatchObject({kind:'REQ',category:'Hardware',priority:'Baixa'}));
 it('prioriza incidente de equipe',()=>expect(classify('A rede parou para toda a equipe').priority).toBe('Crítica'));
 it('calcula SLA crítico',()=>expect(deadline(new Date('2026-12-07T10:00:00Z'),'Crítica').toISOString()).toBe('2026-12-07T11:00:00.000Z'));
 it('identifica problema semelhante',()=>expect(duplicate('Notebook lento após atualização','Meu notebook muito lento após atualização')).toBe(true));
});
