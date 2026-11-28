import { describe, expect, it } from 'vitest';
import type { SessionRecord, SummaryComparison } from '../../types';
import { buildComparison, latestCompleted, NOT_RECORDED } from './comparison';

const current = {
  protocol_id: 'protocol-1',
  protocol_version: 2,
  metrics: {
    completed_reps: 6,
    target_reps: 8,
    projected_knee_angle_min_deg: 71.24,
    projected_knee_angle_max_deg: 118.4,
    projected_range_deg: 47.2,
    target_range_hit_count: 5,
    median_rep_duration_seconds: 4.8,
    usable_frame_pct: 89.5,
  },
  quality_flags: ['CAMERA_SIDE_VIEW_ASSUMED'],
};

const previous: SummaryComparison = {
  previous_session_id: 'session-0',
  previous_started_at: '2026-11-20T09:12:00Z',
  protocol_id: 'protocol-1',
  protocol_version: 2,
  model_version: 'm',
  keypoint_mapping_version: 'k',
  analytics_version: 'a',
  metrics: {
    completed_reps: 8,
    target_reps: 8,
    projected_knee_angle_min_deg: 72,
    projected_knee_angle_max_deg: 116.6,
    usable_frame_pct: 94.1,
  },
  quality_flags: [],
};

describe('buildComparison', () => {
  it('has no comparison when the backend returned none', () => {
    expect(buildComparison(current, null).kind).toBe('none');
    expect(buildComparison(current, undefined).kind).toBe('none');
  });

  it('lists recorded values side by side with their units, rounded to one decimal', () => {
    const view = buildComparison(current, previous);
    expect(view.kind).toBe('ready');
    if (view.kind !== 'ready') return;
    const byId = Object.fromEntries(view.rows.map((r) => [r.id, r]));
    expect(byId.repetitions.current).toBe('6 of 8');
    expect(byId.repetitions.previous).toBe('8 of 8');
    expect(byId['angle-range'].current).toBe('71.2 to 118.4 degrees');
    expect(byId['angle-range'].previous).toBe('72 to 116.6 degrees');
    expect(byId['usable-frames'].current).toBe('89.5%');
    expect(byId['quality-flags'].current).toBe('CAMERA_SIDE_VIEW_ASSUMED');
    expect(byId['quality-flags'].previous).toBe('No quality flags recorded');
  });

  it('turns a missing value into "Not recorded", never zero', () => {
    const view = buildComparison(current, { ...previous, metrics: {} });
    expect(view.kind).toBe('ready');
    if (view.kind !== 'ready') return;
    for (const id of ['repetitions', 'angle-range', 'usable-frames']) {
      expect(view.rows.find((r) => r.id === id)?.previous).toBe(NOT_RECORDED);
    }
  });

  it('keeps a reps count honest when its target is missing', () => {
    const view = buildComparison(current, {
      ...previous,
      metrics: { ...previous.metrics, target_reps: undefined },
    });
    if (view.kind !== 'ready') throw new Error('expected a comparison');
    expect(view.rows[0].previous).toBe('8 (target not recorded)');
  });

  it('refuses to compare across protocol versions, even if the response says so', () => {
    const view = buildComparison(current, { ...previous, protocol_version: 1 });
    expect(view.kind).toBe('incomparable');
    const other = buildComparison(current, { ...previous, protocol_id: 'protocol-2' });
    expect(other.kind).toBe('incomparable');
  });

  it('never calculates a change or uses judging words', () => {
    const view = buildComparison(current, previous);
    if (view.kind !== 'ready') throw new Error('expected a comparison');
    const text = JSON.stringify(view.rows);
    expect(text).not.toMatch(/improv|declin|worse|better|recover|progress|%\s*change|difference/i);
    // Every cell is a recorded value or a label, so no signed deltas appear.
    expect(text).not.toMatch(/[+−]\d/);
  });
});

describe('latestCompleted', () => {
  const record = (over: Partial<SessionRecord>): SessionRecord => ({
    id: 's',
    protocol_id: 'p',
    protocol_version: 1,
    status: 'completed',
    quality_flags: [],
    ...over,
  });

  it('picks the newest completed session by its recorded date', () => {
    const picked = latestCompleted([
      record({ id: 'old', started_at: '2026-11-16T09:10:00Z' }),
      record({ id: 'new', started_at: '2026-11-24T09:15:00Z' }),
      record({ id: 'mid', started_at: '2026-11-20T09:12:00Z' }),
    ]);
    expect(picked?.id).toBe('new');
  });

  it('ignores sessions that are not completed', () => {
    const picked = latestCompleted([
      record({ id: 'done', started_at: '2026-11-16T09:10:00Z' }),
      record({ id: 'review', status: 'review_required', started_at: '2026-11-24T09:15:00Z' }),
    ]);
    expect(picked?.id).toBe('done');
  });

  it('does not guess when no session has a date', () => {
    expect(latestCompleted([record({ id: 'a' }), record({ id: 'b' })])).toBeUndefined();
    expect(latestCompleted([])).toBeUndefined();
  });
});
