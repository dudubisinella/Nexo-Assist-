export type Priority = 'Crítica' | 'Alta' | 'Média' | 'Baixa';
export type Category = 'Acesso' | 'Rede e VPN' | 'Hardware' | 'Software' | 'E-mail' | 'Outros';
export type Kind = 'INC' | 'REQ';
export type State = 'agent' | 'waiting' | 'analyst' | 'closed';
export interface User { id: number; name: string; email: string; role: 'employee' | 'analyst' }
export interface TicketDraft { title: string; description: string; kind: Kind; category: Category; priority: Priority; affected: string; duplicate_id?: number; reopen_id?: number }
export interface Ticket extends TicketDraft { id: number; code: string; owner_id: number; status: string; created_at: string; updated_at: string; due_at: string }
export interface Trace { intent: string; actions: string[]; reason: string; confidence: number; details?: Record<string,unknown> }
export interface Conversation { id: number; user_id: number; state: State; summary: string; analyst_id: number | null; draft: TicketDraft | null; message_count: number; updated_at: string }
