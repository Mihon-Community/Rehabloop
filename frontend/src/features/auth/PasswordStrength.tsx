import { passwordScore } from './passwordScore';

const LABELS = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'] as const;

/** Four-segment meter. The label carries the meaning; colour is secondary. */
export function PasswordStrength({ password, id }: { password: string; id: string }) {
  if (!password) return null;
  const score = password.length < 8 ? 0 : Math.max(1, passwordScore(password));
  return (
    <div className="auth-strength" data-score={score}>
      <div className="auth-strength-bars" aria-hidden="true">
        {[1, 2, 3, 4].map((segment) => (
          <span key={segment} data-on={score >= segment} />
        ))}
      </div>
      <p id={id} className="auth-strength-label">
        Password strength: {LABELS[score]}
      </p>
    </div>
  );
}
