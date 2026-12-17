import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LiveSessionScreen } from './LiveSessionScreen';
import { api, fetchCueAudioObjectUrl, sessionStreamUrl } from '../../lib/api';
import {
  getActiveCameraStream,
  setActiveCameraStream,
  stopActiveCameraStream,
} from '../../lib/camera';
import type { SessionSummary } from '../../types';

vi.mock('../../lib/api', () => ({
  api: {
    startSession: vi.fn(),
    completeSession: vi.fn(),
    abortSession: vi.fn(),
    getExercises: vi.fn(async () => [
      {
        id: 'elbow_flexion',
        name: 'Elbow flexion',
        measured_joint: 'elbow',
        landmarks: {
          left: ['left_shoulder', 'left_elbow', 'left_wrist'],
          right: ['right_shoulder', 'right_elbow', 'right_wrist'],
        },
        camera_view: 'side',
        direction: 'closes',
        visibility: 'arm',
        cue_ids: [],
        mapping_version: 'test-map',
        movenet_mapping_version: 'test-map',
        analytics_version: 'test-analytics',
        enabled: true,
      },
    ]),
  },
  fetchCueAudioObjectUrl: vi.fn(),
  sessionStreamUrl: vi.fn(() => 'ws://localhost:8000/test-stream'),
}));

vi.mock('../../lib/camera', () => ({
  getActiveCameraStream: vi.fn(),
  setActiveCameraStream: vi.fn(),
  stopActiveCameraStream: vi.fn(),
}));

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
    window.setTimeout(() => {
      this.readyState = MockWebSocket.OPEN;
      act(() => this.onopen?.());
    }, 0);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    act(() => this.onclose?.());
  }

  emit(payload: object) {
    act(() => this.onmessage?.({ data: JSON.stringify(payload) }));
  }
}

const sessionResponse = {
  session_id: 'session-1',
  protocol_id: 'protocol-1',
  protocol_version: 1,
  model_version: 'fixture-simulated',
  keypoint_mapping_version: 'test-map',
  analytics_version: 'test-analytics',
  status: 'active',
  metrics: {
    completed_reps: 0,
    target_reps: 5,
    projected_knee_angle_min_deg: 0,
    projected_knee_angle_max_deg: 0,
    projected_range_deg: 0,
    target_range_hit_count: 0,
    median_rep_duration_seconds: 0,
    usable_frame_pct: 0,
  },
  quality_flags: [],
  raw_video_stored: false,
  stream_token: 'new-token',
} as SessionSummary;

describe('LiveSessionScreen', () => {
  const cameraStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
  const resumedStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
  const getUserMedia = vi.fn();

  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket as unknown as typeof WebSocket);
    vi.mocked(getActiveCameraStream).mockReturnValue(cameraStream);
    vi.mocked(api.startSession).mockResolvedValue(sessionResponse);
    vi.mocked(api.completeSession).mockResolvedValue(sessionResponse);
    vi.mocked(fetchCueAudioObjectUrl).mockResolvedValue(null);
    getUserMedia.mockResolvedValue(resumedStream);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/jpeg;base64,ZmFrZQ==',
    );
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
    vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480);
  });

  afterEach(() => {
    // Unmount before restoring mocks, so no effect calls a reset loader.
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function renderLive(routeState: Record<string, unknown> = {}) {
    return render(
      <MemoryRouter
        future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
        initialEntries={[
          {
            pathname: '/sessions/session-1/live',
            state: {
              streamToken: 'token-1',
              consentRecordId: 'consent-1',
              protocolName: 'Synthetic protocol',
              ...routeState,
            },
          },
        ]}
      >
        <Routes>
          <Route path="/sessions/:id/live" element={<LiveSessionScreen />} />
          <Route path="/sessions/:id/result" element={<p>Session result route</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('streams frames and metrics, then stops and resumes the camera on controls', async () => {
    render(
      <MemoryRouter
        future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
        initialEntries={[
          {
            pathname: '/sessions/session-1/live',
            state: {
              streamToken: 'token-1',
              consentRecordId: 'consent-1',
              protocolName: 'Synthetic protocol',
            },
          },
        ]}
      >
        <Routes>
          <Route path="/sessions/:id/live" element={<LiveSessionScreen />} />
          <Route path="/sessions/:id/result" element={<p>Session result route</p>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Streaming')).toBeInTheDocument();
    expect(sessionStreamUrl).toHaveBeenCalledWith('session-1', 'token-1');
    await waitFor(() => expect(MockWebSocket.instances[0]?.sent.length).toBeGreaterThan(0));
    const frame = JSON.parse(MockWebSocket.instances[0].sent[0]) as {
      type: string;
      image_b64: string;
    };
    expect(frame.type).toBe('frame');
    expect(frame.image_b64).toBe('ZmFrZQ==');

    MockWebSocket.instances[0].emit({
      type: 'measurement',
      sequence: 0,
      timestamp_ms: 100,
      projected_knee_angle_deg: 84.2,
      rep_count: 2,
      state: 'RETURNING',
      quality: { usable: true, reason: null, confidence: 0.9 },
      model_version: 'fixture-simulated',
      simulated: true,
    });
    expect(
      await screen.findByText((_, element) => element?.textContent === '84°'),
    ).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('SIMULATED fixture inference')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pause session' }));
    expect(stopActiveCameraStream).toHaveBeenCalled();
    expect(
      await screen.findByText('Camera is off while this session is paused.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Resume session' }));
    expect(await screen.findByText('Streaming')).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(api.startSession).toHaveBeenCalledWith('session-1', 'consent-1');
    expect(setActiveCameraStream).toHaveBeenCalledWith(resumedStream);
    // `session-1` is not a stored (UUID) session, so it cannot be aborted on the server.
    expect(
      screen.queryByRole('button', { name: /stop without a result/i }),
    ).not.toBeInTheDocument();
  });

  it('ends a stored session without a result after confirmation, then goes home', async () => {
    const storedId = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
    vi.mocked(api.abortSession).mockResolvedValue({ ...sessionResponse, status: 'aborted' });
    render(
      <MemoryRouter
        future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
        initialEntries={[
          {
            pathname: `/sessions/${storedId}/live`,
            state: { streamToken: 'token-1', consentRecordId: 'consent-1' },
          },
        ]}
      >
        <Routes>
          <Route path="/sessions/:id/live" element={<LiveSessionScreen />} />
          <Route path="/home" element={<p>Patient home route</p>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /stop without a result/i }));
    const dialog = await screen.findByRole('dialog', {
      name: /stop this session without a result/i,
    });
    expect(dialog).toHaveTextContent(/produces no result, summary or comparison/i);

    // Cancelling keeps the session running and calls nothing.
    fireEvent.click(screen.getByRole('button', { name: /keep recording/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.abortSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /stop without a result/i }));
    const confirm = await screen.findByRole('dialog', {
      name: /stop this session without a result/i,
    });
    fireEvent.click(
      Array.from(confirm.querySelectorAll('button')).find(
        (button) => button.textContent === 'Stop without a result',
      )!,
    );

    expect(await screen.findByText('Patient home route')).toBeInTheDocument();
    expect(api.abortSession).toHaveBeenCalledWith(storedId);
    expect(api.completeSession).not.toHaveBeenCalled();
    expect(stopActiveCameraStream).toHaveBeenCalled();
  });

  it('shows a voice cue caption and mute toggle, and tolerates missing audio support', async () => {
    render(
      <MemoryRouter
        future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
        initialEntries={[
          {
            pathname: '/sessions/session-1/live',
            state: {
              streamToken: 'token-1',
              consentRecordId: 'consent-1',
              protocolName: 'Synthetic protocol',
            },
          },
        ]}
      >
        <Routes>
          <Route path="/sessions/:id/live" element={<LiveSessionScreen />} />
          <Route path="/sessions/:id/result" element={<p>Session result route</p>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Streaming')).toBeInTheDocument();

    MockWebSocket.instances[0].emit({
      type: 'voice_cue',
      cue_id: 'straighten_knee',
      text: 'Slowly straighten your knee.',
      audio_url: '/api/v1/sessions/session-1/voice/straighten_knee/audio',
      sequence: 900,
      timestamp_ms: 500,
      simulated: true,
    });

    expect(await screen.findByText('Slowly straighten your knee.')).toBeInTheDocument();
    expect(screen.getByText(/Voice guidance/)).toBeInTheDocument();

    const mute = screen.getByRole('button', { name: /Mute voice/ });
    fireEvent.click(mute);
    expect(mute).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(mute);
    expect(mute).toHaveAttribute('aria-pressed', 'false');
  });

  it('draws live hip/knee/ankle landmarks when the stream provides them', async () => {
    renderLive();

    expect(await screen.findByText('Streaming')).toBeInTheDocument();
    expect(screen.queryByTestId('pose-overlay')).not.toBeInTheDocument();

    MockWebSocket.instances[0].emit({
      type: 'measurement',
      sequence: 1,
      timestamp_ms: 100,
      projected_knee_angle_deg: 67.8,
      rep_count: 0,
      state: 'REST',
      quality: { usable: true, reason: null, confidence: 0.9 },
      model_version: 'fixture-simulated',
      simulated: true,
      landmarks: {
        selected_hip: { x: 0.2, y: 0.5, confidence: 0.95, valid: true },
        selected_knee: { x: 0.5, y: 0.5, confidence: 0.95, valid: true },
        selected_ankle: { x: 0.42, y: 0.8, confidence: 0.95, valid: true },
      },
    });

    const overlay = await screen.findByTestId('pose-overlay');
    expect(overlay).toBeInTheDocument();
    // 4:3 video into the 400x300 overlay box: x*400, y*300.
    expect(overlay.querySelector('[data-joint="selected_hip"]')).toHaveAttribute('cx', '80');
    expect(overlay.querySelector('[data-joint="selected_knee"]')).toHaveAttribute('cy', '150');
    expect(overlay.querySelector('[data-joint="selected_ankle"]')).toHaveAttribute('cx', '168');
    expect(overlay.querySelector('[data-segment="thigh"]')).toHaveAttribute('x2', '200');
    // Angle arc + estimate label at the knee; no target zone without a band.
    expect(overlay.querySelector('[data-testid="pose-angle-arc"]')).toBeInTheDocument();
    expect(screen.getByTestId('pose-angle-label')).toHaveTextContent(/° est\.$/);
    expect(overlay.querySelector('[data-testid="pose-target-zone"]')).not.toBeInTheDocument();
  });

  it('draws the catalog triplet for an elbow session', async () => {
    renderLive({
      exerciseType: 'elbow_flexion',
      side: 'left',
      landmarkNames: ['left_shoulder', 'left_elbow', 'left_wrist'],
    });

    expect(await screen.findByText('Streaming')).toBeInTheDocument();
    MockWebSocket.instances[0].emit({
      type: 'measurement',
      sequence: 2,
      timestamp_ms: 200,
      projected_knee_angle_deg: 0,
      projected_angle_deg: 112.5,
      exercise_type: 'elbow_flexion',
      measured_joint: 'elbow',
      side: 'left',
      rep_count: 0,
      state: 'EXTENDING',
      quality: { usable: true, reason: null, confidence: 0.9 },
      model_version: 'fixture-simulated',
      simulated: true,
      landmarks: {
        left_shoulder: { x: 0.2, y: 0.4, confidence: 0.95, valid: true },
        left_elbow: { x: 0.5, y: 0.5, confidence: 0.95, valid: true },
        left_wrist: { x: 0.65, y: 0.75, confidence: 0.95, valid: true },
      },
    });

    expect(await screen.findByText('Projected elbow angle estimate')).toBeInTheDocument();
    const overlay = await screen.findByTestId('pose-overlay');
    expect(overlay.querySelector('[data-joint="left_shoulder"]')).toHaveAttribute('cx', '80');
    expect(overlay.querySelector('[data-joint="left_elbow"]')).toHaveAttribute('cx', '200');
    expect(overlay.querySelector('[data-joint="left_wrist"]')).toHaveAttribute('cx', '260');
    expect(overlay.querySelector('[data-segment="upper arm"]')).toBeInTheDocument();
    expect(overlay.querySelector('[data-segment="forearm"]')).toBeInTheDocument();
  });

  it('shades the protocol target zone on the overlay when the route carries a band', async () => {
    renderLive({
      exerciseType: 'elbow_flexion',
      side: 'left',
      landmarkNames: ['left_shoulder', 'left_elbow', 'left_wrist'],
      protocolBands: { targetMinDeg: 95, targetMaxDeg: 115 },
    });

    expect(await screen.findByText('Streaming')).toBeInTheDocument();
    MockWebSocket.instances[0].emit({
      type: 'measurement',
      sequence: 3,
      timestamp_ms: 300,
      projected_knee_angle_deg: 0,
      projected_angle_deg: 112.5,
      exercise_type: 'elbow_flexion',
      measured_joint: 'elbow',
      side: 'left',
      rep_count: 0,
      state: 'EXTENDING',
      quality: { usable: true, reason: null, confidence: 0.9 },
      model_version: 'fixture-simulated',
      simulated: true,
      landmarks: {
        left_shoulder: { x: 0.2, y: 0.4, confidence: 0.95, valid: true },
        left_elbow: { x: 0.5, y: 0.5, confidence: 0.95, valid: true },
        left_wrist: { x: 0.65, y: 0.75, confidence: 0.95, valid: true },
      },
    });

    const overlay = await screen.findByTestId('pose-overlay');
    expect(overlay.querySelector('[data-testid="pose-target-zone"]')).toBeInTheDocument();
    expect(screen.getByText(/Shaded = target range/)).toBeInTheDocument();
  });

  it('plays a voice cue by fetching its authenticated MP3', async () => {
    const audioPlay = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      'Audio',
      vi.fn(() => ({
        play: audioPlay,
        pause: vi.fn(),
        onended: null,
        onerror: null,
      })),
    );
    vi.mocked(fetchCueAudioObjectUrl).mockResolvedValue('blob:voice-cue');

    renderLive();
    expect(await screen.findByText('Streaming')).toBeInTheDocument();

    MockWebSocket.instances[0].emit({
      type: 'voice_cue',
      cue_id: 'straighten_knee',
      text: 'Slowly straighten your knee.',
      audio_url: '/api/v1/sessions/session-1/voice/straighten_knee/audio',
      sequence: 901,
      timestamp_ms: 500,
      simulated: true,
    });

    expect(await screen.findByText('Slowly straighten your knee.')).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchCueAudioObjectUrl).toHaveBeenCalledWith(
        '/api/v1/sessions/session-1/voice/straighten_knee/audio',
      ),
    );
    await waitFor(() => expect(audioPlay).toHaveBeenCalled());
  });
});
