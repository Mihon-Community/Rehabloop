/** Rough, local-only strength estimate (0-4). Never sent anywhere; it only
 * guides the user and does not replace the 8-character minimum. */
export function passwordScore(password: string): number {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  return score;
}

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
