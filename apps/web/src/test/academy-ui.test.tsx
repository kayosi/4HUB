import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, mockApi, renderApp } from './mockApi';
import { NAV_GROUPS } from '../components/layout/navConfig';

const item = (state: string, reason: string | null = null) => ({ state, reason });
const STATUS = { course: item('in_progress'), exam: item('locked', 'Complete and pass all required lessons to unlock.'), challenge: item('locked', 'Pass your final examination to unlock.'), certificate: item('locked', 'Pass the Demo Challenge to receive your certificate.') };
const summary = { id: 'a1', passMark: 70, durationMinutes: null, questionCount: 1, maxAttempts: null, attemptsLeft: null, blocked: null, retryAt: null, openAttemptId: null, passed: false, attempts: [] };

describe('Trading Academy', () => {
  it('lists the five destinations in order', () => {
    expect(NAV_GROUPS.find((g) => g.label === 'Trading Academy')!.items.map((i) => i.label)).toEqual(['Resources', 'My Course', 'Final Exam', 'Demo Challenge', 'My Certificate']);
  });

  it('shows menu states and explains a locked page', async () => {
    mockApi((c) => (c.path === '/academy/status' ? STATUS : c.path === '/academy/exam' ? { unlocked: false, available: true, passed: false, assessment: null } : undefined));
    renderApp('/academy/exam');
    expect(await screen.findByText('Complete and pass all required lessons to unlock.')).toBeInTheDocument();
    const link = await screen.findByRole('link', { name: /Demo Challenge Locked/ });
    expect(link).toHaveAttribute('title', 'Pass your final examination to unlock.');
  });

  it('sends only the chosen answers and shows the server’s result', async () => {
    const attempt = { id: 't1', status: 'open', expiresAt: null, serverNow: new Date().toISOString(), passMark: 70, score: null, passed: null, autoSubmitted: false, answers: {}, questions: [{ id: 'q1', type: 'single', prompt: 'Use a stop?', points: 1, options: [{ id: 'y', text: 'Yes' }, { id: 'n', text: 'No' }] }] };
    const calls = mockApi((c) => {
      if (c.path === '/academy/lessons/l1') return { lesson: { id: 'l1', title: 'Risk', content: 'Text', embedUrl: null, requiresAssessment: true, passed: false }, assessment: summary };
      if (c.path === '/academy/assessments/a1/attempts') return { attempt };
      if (c.path === '/academy/attempts/t1/submit') return { attempt: { ...attempt, status: 'submitted', score: 100, passed: true }, feedback: null };
      return undefined;
    });
    renderApp('/academy/lessons/l1');
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(await screen.findByRole('radio', { name: 'Yes' }));
    await userEvent.click(screen.getByRole('button', { name: 'Finish' }));
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByText(/Passed: 100%/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/academy/attempts/t1/submit')!.body).toEqual({ answers: { q1: 'y' } });
  });

  it('offers no password field when no MT5 bridge is configured', async () => {
    mockApi((c) => (c.path === '/academy/challenge' ? { unlocked: true, connectionAvailable: false, rules: { currency: 'USD' }, methodology: ['Rule one'], startBlock: null, challenge: null, violations: [], history: [] } : undefined));
    renderApp('/academy/challenge');
    expect(await screen.findByText(/connection is not available yet/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Investor password/)).not.toBeInTheDocument();
  });

  it('asks only for the investor password, with consent, when connecting', async () => {
    mockApi((c) => (c.path === '/academy/challenge' ? { unlocked: true, connectionAvailable: true, rules: { currency: 'USD' }, methodology: [], startBlock: null, challenge: null } : undefined));
    renderApp('/academy/challenge');
    const form = within(await screen.findByRole('form', { name: 'Connect MT5 demo account' }));
    expect(form.getByLabelText('Investor password (read-only)')).toHaveAttribute('type', 'password');
    expect(form.getByRole('button', { name: 'Verify and start' })).toBeDisabled();
    expect(form.getByText(/Never enter your main MT5 password/)).toBeInTheDocument();
  });

  it('verifies a certificate publicly and reports an unknown code', async () => {
    mockApi((c) => (c.path === '/certificates/verify/abc' ? apiError(404, 'NOT_FOUND', 'No certificate matches this verification code.') : undefined), null);
    renderApp('/verify/abc');
    expect(await screen.findByText('No certificate matches this verification code.')).toBeInTheDocument();
  });
});
