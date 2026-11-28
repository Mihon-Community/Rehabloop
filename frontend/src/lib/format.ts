/** Prints a session's start date, or says plainly that the API did not supply one. */
export function formatSessionDate(startedAt: string | null | undefined): string {
  if (!startedAt || Number.isNaN(Date.parse(startedAt))) return 'Date not recorded';
  return startedAt.slice(0, 10);
}

/** Axis tick: `MM-DD` for an ISO date, otherwise the label exactly as given. */
export function shortDateLabel(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.slice(5) : value;
}
