import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Check, LockKeyhole } from '@/components/icon';
import { Alert, AlertDescription, AlertTitle, Button, Input } from '@/components/base';
import { Label } from '@/components/ui/label';
import { hasRecoverySession, updatePassword } from '@/lib/auth';
import { AuthCardPage } from './AuthCardPage';
import { PasswordStrength } from './PasswordStrength';

type Phase = 'checking' | 'ready' | 'invalid' | 'done';

/** Landing page for the emailed reset link. Supabase turns the link into a
 * short-lived recovery session; without one the page says the link is not
 * valid and points back to "Forgot password". */
export function ResetPasswordScreen() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>('checking');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    // detectSessionInUrl exchanges the link asynchronously; give it a moment.
    const timer = window.setTimeout(async () => {
      const ok = await hasRecoverySession();
      if (active) setPhase(ok ? 'ready' : 'invalid');
    }, 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) {
      setError('Use at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setError('');
    setPending(true);
    try {
      await updatePassword(password);
      setPhase('done');
      window.setTimeout(() => navigate('/sign-in'), 1800);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update the password.');
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthCardPage
      titleId="reset-title"
      icon={<LockKeyhole className="size-5" />}
      kicker="Account help"
      title="Choose a new password"
    >
      {phase === 'checking' ? (
        <p role="status" className="mt-5 text-sm text-[var(--muted-foreground)]">
          Checking your reset link…
        </p>
      ) : null}

      {phase === 'invalid' ? (
        <div className="mt-5 space-y-4">
          <Alert variant="warning" icon={<AlertCircle className="size-5" />}>
            <AlertTitle>This link is not valid</AlertTitle>
            <AlertDescription>
              The reset link may have expired or already been used. Request a new one to continue.
            </AlertDescription>
          </Alert>
          <Button asChild className="w-full">
            <Link to="/forgot-password">Request a new link</Link>
          </Button>
        </div>
      ) : null}

      {phase === 'done' ? (
        <div role="status" className="mt-5">
          <Alert variant="info" icon={<Check className="size-5" />}>
            <AlertTitle>Password updated</AlertTitle>
            <AlertDescription>Taking you to sign in…</AlertDescription>
          </Alert>
        </div>
      ) : null}

      {phase === 'ready' ? (
        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          {error ? (
            <Alert variant="destructive" icon={<AlertCircle className="size-5" />}>
              <AlertTitle>Check the fields below</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <div>
            <Label htmlFor="new-password" className="mb-1.5 block">
              New password
            </Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-describedby="new-password-strength"
              className="auth-input !pl-3"
            />
            <PasswordStrength password={password} id="new-password-strength" />
          </div>
          <div>
            <Label htmlFor="confirm-new-password" className="mb-1.5 block">
              Confirm new password
            </Label>
            <Input
              id="confirm-new-password"
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              className="auth-input !pl-3"
            />
          </div>
          <Button type="submit" size="lg" loading={pending} className="w-full">
            {pending ? (
              'Saving…'
            ) : (
              <>
                Update password <ArrowRight aria-hidden="true" />
              </>
            )}
          </Button>
        </form>
      ) : null}
    </AuthCardPage>
  );
}
