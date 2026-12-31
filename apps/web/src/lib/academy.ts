import { useEffect, useState } from 'react';
import { api } from './api';

export type MenuState = 'available' | 'in_progress' | 'completed' | 'locked' | 'passed' | 'failed';
export interface AcademyStatus { course: Item; exam: Item; challenge: Item; certificate: Item }
interface Item { state: MenuState; reason: string | null }
export const STATE_LABEL: Record<string, string> = {
  available: 'Available', in_progress: 'In progress', completed: 'Completed', locked: 'Locked', passed: 'Passed', failed: 'Failed',
  not_started: 'Not started', assessment_pending: 'Assessment pending',
};

/** Menu indicators only; the server enforces every lock. Failures leave the menu without indicators. */
export function useAcademyStatus(key: string): AcademyStatus | null {
  const [status, setStatus] = useState<AcademyStatus | null>(null);
  useEffect(() => {
    let live = true;
    api<AcademyStatus>('/academy/status').then((s) => { if (live && s?.course) setStatus(s); }, () => undefined);
    return () => { live = false; };
  }, [key]);
  return status;
}

export const money = (minor: number, currency = 'USD') => `${currency} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString() : 'Never');

export interface Question { id: string; type: 'single' | 'multiple' | 'truefalse' | 'short' | 'matching'; prompt: string; points: number; options: { id: string; text: string }[]; matches?: string[] }
export type Answer = string | string[] | Record<string, string>;
export interface Attempt {
  id: string; status: 'open' | 'submitted'; expiresAt: string | null; serverNow: string; passMark: number; score: number | null; passed: boolean | null;
  autoSubmitted: boolean; questions?: Question[]; answers?: Record<string, Answer>;
}
export interface Feedback { revisit: string[]; questions: { id: string; prompt: string; correct: boolean; earned: number; points: number; explanation?: string; correctAnswer?: string }[] }
export interface Summary {
  id: string; passMark: number; durationMinutes: number | null; questionCount: number; maxAttempts: number | null; attemptsLeft: number | null;
  blocked: string | null; retryAt: string | null; openAttemptId: string | null; passed: boolean;
  attempts: { id: string; number: number; status: string; score: number | null; passed: boolean | null; at: string | null }[];
}
