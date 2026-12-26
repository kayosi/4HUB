import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api, ApiError } from '../lib/api';
import { Alert, Button, Card, Field, PasswordField } from '../components/ui';
import { Icon } from '../components/ui/Icon';
import { Logo } from '../components/brand/Logo';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function useForm() {
  const [error, setError] = useState<string>();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => {
    if (e instanceof ApiError) {
      setError(e.details ? undefined : e.message);
      setFields(e.details ?? {});
    } else setError('Something went wrong. Please try again.');
  };
  return { error, setError, fields, setFields, busy, setBusy, fail };
}

const read = (e: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const f = useForm();
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = read(e);
    const errs: Record<string, string> = {};
    if (!EMAIL_RE.test(v.email ?? '')) errs.email = 'Enter a valid email address';
    if (!v.password) errs.password = 'Enter your password';
    f.setFields(errs);
    f.setError(undefined);
    if (Object.keys(errs).length) return;
    f.setBusy(true);
    try {
      await login(v.email!, v.password!);
      nav((loc.state as { from?: string } | null)?.from ?? '/dashboard', { replace: true });
    } catch (err) {
      f.fail(err);
    } finally {
      f.setBusy(false);
    }
  };
  return (
    <div className="container page page-narrow">
      <div className="auth-brand"><Logo /></div>
      <Card>
        <h1 style={{ fontSize: '1.6rem' }}>Sign in</h1>
        <form className="stack" onSubmit={submit} noValidate>
          {f.error && <Alert>{f.error}</Alert>}
          <Field label="Email" name="email" type="email" autoComplete="email" error={f.fields.email} />
          <PasswordField label="Password" name="password" autoComplete="current-password" error={f.fields.password} />
          <Button type="submit" block loading={f.busy}>Sign in</Button>
        </form>
        <p className="muted" style={{ marginTop: 16 }}>
          <Link to="/forgot-password">Forgot password?</Link> · <Link to="/register">Create account</Link>
        </p>
      </Card>
    </div>
  );
}

const MIN_PASSWORD = 10;
const MAX_PASSWORD = 128;

export function Register() {
  const { register } = useAuth();
  const nav = useNavigate();
  const f = useForm();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [confirmTouched, setConfirmTouched] = useState(false);
  const longEnough = pw.length >= MIN_PASSWORD;
  const mismatch = confirm.length > 0 && confirm !== pw;
  // Live mismatch feedback appears once the person has typed in (or left) the confirm field; a submit attempt always validates everything.
  const liveConfirmError = confirmTouched && mismatch ? 'Passwords do not match' : undefined;
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = read(e);
    const errs: Record<string, string> = {};
    if ((v.displayName ?? '').trim().length < 2) errs.displayName = 'Enter at least 2 characters';
    if (!EMAIL_RE.test(v.email ?? '')) errs.email = 'Enter a valid email address';
    if ((v.password ?? '').length < MIN_PASSWORD) errs.password = `Use at least ${MIN_PASSWORD} characters`;
    else if ((v.password ?? '').length > MAX_PASSWORD) errs.password = `Use at most ${MAX_PASSWORD} characters`;
    if (!v.confirmPassword) errs.confirmPassword = 'Confirm your password';
    else if (v.confirmPassword !== v.password) errs.confirmPassword = 'Passwords do not match';
    f.setFields(errs);
    f.setError(undefined);
    if (Object.keys(errs).length) return;
    f.setBusy(true);
    try {
      await register(v.displayName!, v.email!, v.password!, v.confirmPassword!);
      nav('/dashboard', { replace: true });
    } catch (err) {
      f.fail(err);
    } finally {
      f.setBusy(false);
    }
  };
  return (
    <div className="container page page-narrow">
      <div className="auth-brand"><Logo /></div>
      <Card>
        <h1 style={{ fontSize: '1.6rem' }}>Create your account</h1>
        <p className="muted" style={{ marginTop: 6 }}>Free to join. Public signal previews, trading resources and community rooms are included.</p>
        <form className="stack" onSubmit={submit} noValidate style={{ marginTop: 16 }}>
          {f.error && <Alert>{f.error}</Alert>}
          <Field label="Display name" name="displayName" autoComplete="nickname" placeholder="How you appear to other members" error={f.fields.displayName} />
          <Field label="Email" name="email" type="email" autoComplete="email" placeholder="you@example.com" error={f.fields.email} />
          <PasswordField
            label="Password"
            name="password"
            autoComplete="new-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            maxLength={MAX_PASSWORD}
            aria-describedby="pw-rules"
            error={f.fields.password}
          />
          <p id="pw-rules" className={`pw-rule${longEnough ? ' pw-rule-met' : ''}`}>
            <Icon name={longEnough ? 'check' : 'lock'} size={14} />
            <span>At least {MIN_PASSWORD} characters{longEnough ? ' — met' : ''}</span>
          </p>
          <PasswordField
            label="Confirm password"
            name="confirmPassword"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            onBlur={() => setConfirmTouched(true)}
            maxLength={MAX_PASSWORD}
            error={f.fields.confirmPassword ?? liveConfirmError}
          />
          <Button type="submit" block loading={f.busy}>{f.busy ? 'Creating account…' : 'Create account'}</Button>
        </form>
        <p className="muted" style={{ marginTop: 16 }}>Already a member? <Link to="/login">Sign in</Link></p>
      </Card>
    </div>
  );
}

export function ForgotPassword() {
  const f = useForm();
  const [sent, setSent] = useState(false);
  const [noEmail, setNoEmail] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { email } = read(e);
    if (!EMAIL_RE.test(email ?? '')) return f.setFields({ email: 'Enter a valid email address' });
    f.setFields({});
    f.setBusy(true);
    try {
      const r = await api<{ emailEnabled?: boolean }>('/auth/password-reset/request', { method: 'POST', body: { email } });
      setNoEmail(r?.emailEnabled === false);
      setSent(true);
    } catch (err) {
      f.fail(err);
    } finally {
      f.setBusy(false);
    }
  };
  return (
    <div className="container page page-narrow">
      <div className="auth-brand"><Logo /></div>
      <Card>
        <h1 style={{ fontSize: '1.6rem' }}>Reset password</h1>
        {sent ? (
          noEmail
            ? <Alert kind="info">Password-reset email is not set up on this site yet. Please contact the site administrator.</Alert>
            : <Alert kind="success">If an account exists for that email, a reset link has been sent. Check your spam folder too.</Alert>
        ) : (
          <form className="stack" onSubmit={submit} noValidate>
            {f.error && <Alert>{f.error}</Alert>}
            <Field label="Email" name="email" type="email" autoComplete="email" error={f.fields.email} />
            <Button type="submit" block loading={f.busy}>Send reset link</Button>
          </form>
        )}
        <p className="muted" style={{ marginTop: 16 }}><Link to="/login">Back to sign in</Link></p>
      </Card>
    </div>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const f = useForm();
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { password, confirmPassword } = read(e);
    if ((password ?? '').length < 10) return f.setFields({ password: 'Use at least 10 characters' });
    if (password !== confirmPassword) return f.setFields({ confirmPassword: 'Passwords do not match' });
    f.setFields({});
    f.setError(undefined);
    f.setBusy(true);
    try {
      await api('/auth/password-reset/confirm', { method: 'POST', body: { token, password } });
      setDone(true);
    } catch (err) {
      f.fail(err);
    } finally {
      f.setBusy(false);
    }
  };
  return (
    <div className="container page page-narrow">
      <div className="auth-brand"><Logo /></div>
      <Card>
        <h1 style={{ fontSize: '1.6rem' }}>Choose a new password</h1>
        {!token ? (
          <Alert>This reset link is missing its token. Request a new one.</Alert>
        ) : done ? (
          <Alert kind="success">Password updated. <Link to="/login">Sign in</Link> with your new password.</Alert>
        ) : (
          <form className="stack" onSubmit={submit} noValidate>
            {f.error && <Alert>{f.error} <Link to="/forgot-password">Request a new link</Link></Alert>}
            <PasswordField label="New password" name="password" autoComplete="new-password" hint="At least 10 characters" error={f.fields.password} />
            <PasswordField label="Confirm new password" name="confirmPassword" autoComplete="new-password" error={f.fields.confirmPassword} />
            <Button type="submit" block loading={f.busy}>Update password</Button>
          </form>
        )}
      </Card>
    </div>
  );
}
