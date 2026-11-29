import { describe, expect, it } from 'vitest';
import type { DemoProtocol, Protocol } from '../types';
import { toProtocolParameters, toProtocolView } from './data';

const draft: DemoProtocol = {
  id: '00000000-0000-0000-0000-000000000101',
  name: 'Seated knee extension',
  side: 'right',
  target_reps: 8,
  target_angle_min_deg: 110,
  target_angle_max_deg: 125,
  rest_angle_min_deg: 70,
  rest_angle_max_deg: 80,
  version: 2,
  approved: true,
};

function protocolWith(parameters: Record<string, unknown>): Protocol {
  return {
    id: draft.id,
    patient_id: '00000000-0000-0000-0000-000000000001',
    clinician_id: '00000000-0000-0000-0000-000000000002',
    protocol_name: draft.name,
    version: 2,
    parameters,
    approved_at: '2026-11-01T10:00:00Z',
    active: true,
  } as Protocol;
}

describe('follow_up_interval_days protocol parameter', () => {
  it('is left out of the payload when the clinician did not set one', () => {
    expect(toProtocolParameters(draft)).not.toHaveProperty('follow_up_interval_days');
  });

  it('is sent as entered when set', () => {
    expect(toProtocolParameters({ ...draft, follow_up_interval_days: 14 })).toMatchObject({
      follow_up_interval_days: 14,
    });
  });

  it('is read back from a stored protocol, and never invented when absent', () => {
    expect(
      toProtocolView(protocolWith({ follow_up_interval_days: 7 })).follow_up_interval_days,
    ).toBe(7);
    expect(toProtocolView(protocolWith({})).follow_up_interval_days).toBeUndefined();
    expect(
      toProtocolView(protocolWith({ follow_up_interval_days: 2.5 })).follow_up_interval_days,
    ).toBeUndefined();
    expect(
      toProtocolView(protocolWith({ follow_up_interval_days: '7' })).follow_up_interval_days,
    ).toBeUndefined();
  });
});
