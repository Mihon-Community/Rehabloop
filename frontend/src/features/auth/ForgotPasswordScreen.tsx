import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, LockKeyhole, Mail } from '@/components/icon';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Input,
} from '@/components/base';
import { Label } from '@/components/ui/label';
import { requestPasswordReset, supabaseConfigured } from '@/lib/auth';
import { AuthCardPage } from './AuthCardPage';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Asks for an email and requests a reset link. The confirmation is the same
 * whether or not the address has an account, so it never reveals who is
 * registered. */
export function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState('');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure('');
    if (!EMAIL_PATTERN.test(email)) {
      setError('Enter a valid email address.');
      return;
    }
    setError('');
    if (!supabaseConfigured) {
      setFailure('Accounts are not configured in this demo build, so no email can be sent.');
      return;
    }
    setPending(true);
    try {
      await requestPasswordReset(email);
      setSent(true);
    } catch {
      setFailure('We could not send the email right now. Please try again in a moment.');
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthCardPage
      titleId="forgot-title"
      icon={<LockKeyhole className="size-5" />}
      kicker="Account help"
      title="Reset your password"
    >
      {sent ? (
        <div className="mt-5 space-y-4" role="status">
          <Alert variant="info" icon={<CheckCircle2 className="size-5" />}>
            <AlertTitle>Check your email</AlertTitle>
            <AlertDescription>
              If an account exists for that address, we have sent a link to reset the password. The
              link may take a few minutes to arrive.
            </AlertDescription>
          </Alert>
          <Button variant="outline" asChild className="w-full">
            <Link to="/sign-in">Back to sign in</Link>
          </Button>
        </div>
      ) : (
        <>
          <p className="mt-3 text-sm text-[var(--muted-foreground)]">
            Enter the email you signed up with and we will send you a link to choose a new password.
          </p>
          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
            {failure ? (
              <Alert variant="destructive" icon={<AlertCircle className="size-5" />}>
                <AlertTitle>Could not send the link</AlertTitle>
                <AlertDescription>{failure}</AlertDescription>
              </Alert>
            ) : null}
            <div>
              <Label htmlFor="reset-email" className="mb-1.5 block">
                Email address
              </Label>
              <div className="auth-input-wrap">
                <Mail
                  className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-foreground)]"
                  aria-hidden="true"
                />
                <Input
                  id="reset-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'reset-email-error' : undefined}
                  placeholder="you@example.com"
                  className="auth-input focus-visible:shadow-[var(--glow-ring)]"
                />
              </div>
              {error ? (
                <p
                  id="reset-email-error"
                  className="mt-1.5 flex items-start gap-1.5 text-sm font-medium text-[var(--danger)]"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </p>
              ) : null}
            </div>
            <Button type="submit" size="lg" loading={pending} className="w-full">
              {pending ? (
                'Sending…'
              ) : (
                <>
                  Send reset link <ArrowRight aria-hidden="true" />
                </>
              )}
            </Button>
          </form>
          <p className="mt-5 border-t border-[var(--glass-border)] pt-4 text-sm">
            <Link to="/sign-in" className="font-semibold">
              Back to sign in
            </Link>
          </p>
        </>
      )}
    </AuthCardPage>
  );
}
