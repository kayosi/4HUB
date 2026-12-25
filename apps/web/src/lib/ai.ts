export interface AiStatus {
  configured: boolean; premium: boolean; limit: number; used: number; remaining: number; resetsAt: string;
  capabilities: { chart: boolean; journal: boolean }; maxImageMb: number; retentionDays: number;
}
export interface AiMessage { id: string; role: 'user' | 'assistant'; kind: 'chat' | 'chart' | 'signal' | 'journal'; content: string; sources?: string[]; disclaimer?: string }
export interface AiReply { conversationId: string | null; message: AiMessage }
export interface AiConversation { id: string; title: string; updatedAt: string }
/** What another page hands to /ai through router state. */
export interface AiIntent { question?: string; explain?: string; key?: string; mode?: AiMode }
export type AiMode = 'ask' | 'chart' | 'journal';

/** A UUID for idempotent submissions. randomUUID needs a secure context, so build one when it is missing. */
export function requestKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40; b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
