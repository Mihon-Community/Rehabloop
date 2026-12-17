import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Eye,
  EyeOff,
  FlaskConical,
  Pause,
  Play,
  Radio,
  Square,
  Video,
  VideoOff,
  XCircle,
} from 'lucide-react';
import '../../styles/session.css';
import { SimulatedBadge } from '../../components/SimulatedBadge';
import { PageHeader } from '../../components/PageHeader';
import { PageSection } from '../../components/PageSection';
import { StateMessage } from '../../components/StateMessage';
import { StatusPill } from '../../components/StatusPill';
import { Button } from '../../components/base';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { api, fetchCueAudioBytes, fetchCueAudioObjectUrl, sessionStreamUrl } from '../../lib/api';
import { VoiceCuePlayer } from '../../lib/voicePlayback';
import {
  frameSequenceStorageKey,
  frameTimestampStorageKey,
  nextFrameTimestamp,
  readLastFrameTimestamp,
  readNextFrameSequence,
  writeLastFrameTimestamp,
  writeNextFrameSequence,
} from '../../lib/stream';
import { isUuid } from '../../lib/data';
import {
  getActiveCameraStream,
  setActiveCameraStream,
  stopActiveCameraStream,
} from '../../lib/camera';
import {
  initialStreamState,
  reduceStreamEvent,
  isVoiceCueEvent,
  type StreamState,
} from '../../lib/stream';
import type {
  MeasurementEvent,
  QualityWarningEvent,
  StreamErrorEvent,
  StreamLandmark,
  VoiceCueEvent,
} from '../../types';
import { exerciseTriplet, loadExercises, type Exercise } from '../../lib/data';
import {
  arcPath,
  emaPoint,
  interiorAngleDeg,
  mapLandmarkToBox,
  OVERLAY_BOX_HEIGHT,
  OVERLAY_BOX_WIDTH,
  phaseColor,
  sectorPath,
  signedSweep,
  type BoxPoint,
} from '../../lib/poseOverlay';
import { useSessionLinks } from './sessionLinks';

type LiveRouteState = {
  streamToken?: string;
  consentRecordId?: string;
  protocolName?: string;
  exerciseType?: string;
  side?: 'left' | 'right';
  landmarkNames?: [string, string, string];
  /**
   * Target angle band copied from the session's clinician-supplied protocol
   * parameters at setup time. Absent on deep links/remounts without state:
   * the overlay then shows no target zone rather than inventing one.
   */
  protocolBands?: { targetMinDeg: number; targetMaxDeg: number };
  /** Server session start, so frame timestamps stay monotonic after a remount. */
  startedAt?: string;
};

function PoseOverlay({
  landmarks,
  usable,
  landmarkNames = ['selected_hip', 'selected_knee', 'selected_ankle'],
  segmentLabels = ['thigh', 'shin'],
  videoSize,
  mirrored = false,
  state,
  band,
}: {
  landmarks?: Record<string, StreamLandmark>;
  usable: boolean;
  landmarkNames?: [string, string, string];
  segmentLabels?: [string, string];
  videoSize?: { width: number; height: number } | null;
  mirrored?: boolean;
  state?: string;
  band?: { targetMinDeg: number; targetMaxDeg: number } | null;
}) {
  const [a, b, c] = landmarkNames;
  // EMA smoothing per landmark so the guide does not jitter frame to frame.
  const smoothedRef = useRef(new Map<string, BoxPoint>());
  const namesKeyRef = useRef('');
  const namesKey = landmarkNames.join('|');
  if (namesKeyRef.current !== namesKey) {
    namesKeyRef.current = namesKey;
    smoothedRef.current = new Map();
  }
  const points = ([a, b, c] as const).map((name) => {
    const landmark = landmarks?.[name];
    if (!usable || !landmark?.valid) {
      smoothedRef.current.delete(name);
      return null;
    }
    const mapped = mapLandmarkToBox(landmark, videoSize, mirrored);
    const smoothed = emaPoint(smoothedRef.current.get(name), mapped, 0.45);
    smoothedRef.current.set(name, smoothed);
    return smoothed;
  });
  if (!points[0] || !points[1] || !points[2]) return null;
  const [first, second, third] = points as [BoxPoint, BoxPoint, BoxPoint];
  const color = phaseColor(state);
  const angleDeg = interiorAngleDeg(first, second, third);
  const dirToFirst = Math.atan2(first.y - second.y, first.x - second.x);
  const dirToThird = Math.atan2(third.y - second.y, third.x - second.x);
  const sweep = signedSweep(dirToFirst, dirToThird);
  const len1 = Math.hypot(first.x - second.x, first.y - second.y);
  const len2 = Math.hypot(third.x - second.x, third.y - second.y);
  const arcRadius = Math.min(44, Math.max(14, Math.min(len1, len2) * 0.3));
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const bandSector =
    band && Math.abs(sweep) > 0.001
      ? sectorPath(
          second,
          Math.min(72, Math.max(20, Math.min(len1, len2) * 0.55)),
          dirToFirst + Math.sign(sweep) * toRad(band.targetMinDeg),
          Math.sign(sweep) * toRad(Math.max(0, band.targetMaxDeg - band.targetMinDeg)),
        )
      : null;
  const labelAngle = dirToFirst + sweep / 2;
  const labelRadius = arcRadius + 15;
  const labelX = second.x + labelRadius * Math.cos(labelAngle);
  const labelY = second.y + labelRadius * Math.sin(labelAngle);
  return (
    <svg
      className="pose-overlay"
      viewBox={`0 0 ${OVERLAY_BOX_WIDTH} ${OVERLAY_BOX_HEIGHT}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="pose-overlay"
      data-angle-deg={Math.round(angleDeg)}
    >
      {bandSector ? (
        <path
          d={bandSector}
          data-testid="pose-target-zone"
          fill={color}
          fillOpacity={0.18}
          stroke="none"
        />
      ) : null}
      <line
        data-segment={segmentLabels[0]}
        x1={first.x}
        y1={first.y}
        x2={second.x}
        y2={second.y}
        stroke={color}
        strokeWidth={5}
        strokeLinecap="round"
      />
      <line
        data-segment={segmentLabels[1]}
        x1={second.x}
        y1={second.y}
        x2={third.x}
        y2={third.y}
        stroke={color}
        strokeWidth={5}
        strokeLinecap="round"
      />
      <path
        d={arcPath(second, arcRadius, dirToFirst, sweep)}
        data-testid="pose-angle-arc"
        fill="none"
        stroke={color}
        strokeWidth={3}
      />
      <circle
        data-joint={a}
        cx={first.x}
        cy={first.y}
        r={9}
        fill="#ffffff"
        stroke={color}
        strokeWidth={3}
      />
      <circle
        data-joint={b}
        cx={second.x}
        cy={second.y}
        r={11}
        fill="#ffffff"
        stroke={color}
        strokeWidth={3}
      />
      <circle
        data-joint={c}
        cx={third.x}
        cy={third.y}
        r={9}
        fill="#ffffff"
        stroke={color}
        strokeWidth={3}
      />
      <text
        className="angle-label"
        x={labelX}
        y={labelY}
        textAnchor="middle"
        dominantBaseline="middle"
        data-testid="pose-angle-label"
      >
        {`${Math.round(angleDeg)}° est.`}
      </text>
    </svg>
  );
}

type SessionEvent = MeasurementEvent | QualityWarningEvent | StreamErrorEvent;

const configuredFrameRate = Number(import.meta.env.VITE_FRAME_SAMPLE_RATE ?? 8);
const FRAME_RATE = Number.isFinite(configuredFrameRate)
  ? Math.min(8, Math.max(5, configuredFrameRate))
  : 8;
let cameraDisposalTimer: number | undefined;

/** Screen 5 — live metrics from the session WebSocket, with pause/end and quality states. */
export function LiveSessionScreen() {
  const { id: sessionId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { refresh: refreshSessionLinks } = useSessionLinks();
  const routeState = (location.state ?? {}) as LiveRouteState;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoSize, setVideoSize] = useState<{ width: number; height: number } | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const sequenceRef = useRef(0);
  const sessionStartAtRef = useRef(
    routeState.startedAt ? Date.parse(routeState.startedAt) || Date.now() : Date.now(),
  );
  // Persist the last timestamp per session across remounts/reloads. A remount
  // can reset component refs, and restarting the clock makes the backend reject
  // the first frames with TEMPORAL_GAP or NON_MONOTONIC_TIMESTAMP.
  const timestampStorageKey = frameTimestampStorageKey(sessionId);
  const sequenceStorageKey = frameSequenceStorageKey(sessionId);
  const lastTimestampRef = useRef<number>(-1);
  const manualCloseRef = useRef(false);

  const [streamToken, setStreamToken] = useState(routeState.streamToken ?? '');
  const [consentRecordId] = useState(routeState.consentRecordId ?? '');
  const [protocolName] = useState(routeState.protocolName ?? 'Assigned protocol');
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const exerciseType = routeState.exerciseType ?? 'knee_extension';
  const side: 'left' | 'right' = routeState.side ?? 'left';
  const exercise = useMemo(
    () => exercises.find((item) => item.id === exerciseType) ?? null,
    [exercises, exerciseType],
  );
  const landmarkNames = useMemo<[string, string, string]>(
    () =>
      routeState.landmarkNames ??
      exerciseTriplet(exercise, side) ?? ['selected_hip', 'selected_knee', 'selected_ankle'],
    [routeState.landmarkNames, exercise, side],
  );
  const segmentLabels: [string, string] = exercise
    ? exercise.measured_joint === 'knee'
      ? ['thigh', 'shin']
      : exercise.measured_joint === 'elbow'
        ? ['upper arm', 'forearm']
        : ['torso', 'upper arm']
    : ['thigh', 'shin'];
  const jointLabel = exercise?.measured_joint ?? 'knee';
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(getActiveCameraStream());
  useEffect(() => {
    let mounted = true;
    loadExercises()
      .then((result) => {
        if (mounted) setExercises(result.data);
      })
      .catch(() => {
        if (mounted) setExercises([]);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const [paused, setPaused] = useState(!getActiveCameraStream() || !routeState.streamToken);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [abortConfirmOpen, setAbortConfirmOpen] = useState(false);
  const [aborting, setAborting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [qualityMessage, setQualityMessage] = useState('Waiting for the first frame…');
  const [stream, setStream] = useState<StreamState>(initialStreamState);
  const [simulated, setSimulated] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [received, setReceived] = useState(0);
  // Spoken guidance (backend ElevenLabs cues). Captions always show; audio is
  // queued through a single <audio> element and a rep cue pre-empts playback.
  const [voiceCue, setVoiceCue] = useState<{
    cue_id: string;
    text: string;
    audio_url: string | null;
  } | null>(null);
  const [voiceMuted, setVoiceMuted] = useState(false);
  // Fallback playback (cue not preloaded): one <audio> element at a time,
  // fetched with the bearer token and played from a blob URL.
  const voiceFallbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceFallbackFinishRef = useRef<(() => void) | null>(null);
  const voicePlayerRef = useRef<VoiceCuePlayer | null>(null);

  const fallbackPlayCue = useCallback(async (audioUrl: string): Promise<void> => {
    const objectUrl = await fetchCueAudioObjectUrl(audioUrl).catch(() => null);
    if (!objectUrl) return;
    await new Promise<void>((resolve) => {
      const audio = new Audio(objectUrl);
      voiceFallbackAudioRef.current = audio;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        voiceFallbackFinishRef.current = null;
        voiceFallbackAudioRef.current = null;
        if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(objectUrl);
        resolve();
      };
      voiceFallbackFinishRef.current = finish;
      audio.onended = finish;
      audio.onerror = finish;
      // Autoplay can be blocked before a user gesture; advancing on
      // rejection avoids a stalled queue (the caption still shows).
      void audio.play().catch(() => finish());
    });
  }, []);

  const fallbackStopCue = useCallback(() => {
    voiceFallbackFinishRef.current?.();
    voiceFallbackAudioRef.current?.pause();
    voiceFallbackAudioRef.current = null;
  }, []);

  const getVoicePlayer = useCallback(() => {
    if (!voicePlayerRef.current) {
      voicePlayerRef.current = new VoiceCuePlayer({
        fetchBytes: (cueId) =>
          sessionId ? fetchCueAudioBytes(sessionId, cueId) : Promise.resolve(null),
        createContext: () => new AudioContext(),
        sessionElapsedMs: () => Math.max(0, Date.now() - sessionStartAtRef.current),
        fallbackPlay: fallbackPlayCue,
        fallbackStop: fallbackStopCue,
        log: (entry) => {
          const w = window as unknown as { __voicePlaybackLog?: unknown[] };
          w.__voicePlaybackLog = [...(w.__voicePlaybackLog ?? []), entry].slice(-200);
        },
      });
    }
    return voicePlayerRef.current;
  }, [fallbackPlayCue, fallbackStopCue, sessionId]);

  // Preload + decode this exercise's cue set (plus rep cues) once, so a cue
  // plays from memory instead of paying a network fetch when it arrives.
  // Measured before: median 442 ms fetch per cue on localhost.
  useEffect(() => {
    if (!sessionId) return;
    const repIds = Array.from({ length: 12 }, (_, i) => `rep_${i + 1}`);
    void getVoicePlayer().preload([...(exercise?.cue_ids ?? []), ...repIds]);
  }, [exercise, getVoicePlayer, sessionId]);

  useEffect(() => {
    getVoicePlayer().setMuted(voiceMuted);
  }, [getVoicePlayer, voiceMuted]);

  const stopVoiceCueAudio = useCallback(() => {
    voicePlayerRef.current?.stopAll();
  }, []);

  const handleVoiceCue = useCallback(
    (cue: VoiceCueEvent) => {
      setVoiceCue({ cue_id: cue.cue_id, text: cue.text, audio_url: cue.audio_url });
      if (voiceMuted) return;
      // The player drops stale cues (>700 ms old on the session clock),
      // pre-empts on rep cues, and keeps at most one pending cue.
      getVoicePlayer().play({
        cue_id: cue.cue_id,
        timestamp_ms: cue.timestamp_ms,
        audio_url: cue.audio_url,
      });
    },
    [getVoicePlayer, voiceMuted],
  );

  // Recover the last frame timestamp after a remount so the first frame on a
  // new socket is never older than the engine's last accepted timestamp.
  // The frame sequence is recovered the same way: resetting it to 0 would
  // look like a new stream to the vision fixture replay, which would restart
  // its labelled sequence and re-count reps already counted in this session.
  useEffect(() => {
    if (!timestampStorageKey || typeof window === 'undefined') return;
    lastTimestampRef.current = readLastFrameTimestamp(timestampStorageKey);
    sequenceRef.current = readNextFrameSequence(sequenceStorageKey);
  }, [timestampStorageKey, sequenceStorageKey]);

  // The socket effect is created once per stream; keep it calling the latest
  // handler (e.g. after a mute toggle) without reconnecting.
  const handleVoiceCueRef = useRef(handleVoiceCue);
  const stopVoiceCueAudioRef = useRef(stopVoiceCueAudio);
  useEffect(() => {
    handleVoiceCueRef.current = handleVoiceCue;
    stopVoiceCueAudioRef.current = stopVoiceCueAudio;
  }, [handleVoiceCue, stopVoiceCueAudio]);

  useEffect(() => {
    if (videoRef.current && cameraStream) {
      videoRef.current.srcObject = cameraStream;
      void videoRef.current.play().catch(() => undefined);
    }
  }, [cameraStream]);

  useEffect(() => {
    if (!sessionId || !streamToken || !cameraStream || paused) return;

    let cancelled = false;
    let socket: WebSocket | null = null;
    let frameTimer: number | undefined;

    // Delay connection by one task so React StrictMode's development-only
    // mount/cleanup check does not open and immediately revoke a stream token.
    const connectTimer = window.setTimeout(() => {
      if (cancelled) return;
      socket = new WebSocket(sessionStreamUrl(sessionId, streamToken));
      socketRef.current = socket;
      setError('');
      setConnected(false);
      setQualityMessage('Connecting to the vision service…');

      socket.onopen = () => {
        setConnected(true);
        setQualityMessage('Camera connected. Keep the full selected leg visible.');
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) {
          setError('This browser could not prepare camera frames.');
          return;
        }

        frameTimer = window.setInterval(
          () => {
            const video = videoRef.current;
            if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
            if (!video.videoWidth || !video.videoHeight) return;
            if (socket?.readyState !== WebSocket.OPEN) return;

            const scale = Math.min(1, 640 / video.videoWidth);
            canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const encoded = canvas.toDataURL('image/jpeg', 0.65).split(',', 2)[1];
            if (!encoded) return;
            // Wall-clock elapsed since the server-side session start. The
            // max with the previous timestamp keeps the stream monotonic even
            // if the live screen remounts (pause/resume or reload), which the
            // backend rejects with NON_MONOTONIC_TIMESTAMP.
            const timestamp = nextFrameTimestamp(
              Math.max(0, Date.now() - sessionStartAtRef.current),
              lastTimestampRef.current,
            );
            lastTimestampRef.current = timestamp;
            writeLastFrameTimestamp(timestampStorageKey, timestamp);
            socket.send(
              JSON.stringify({
                type: 'frame',
                session_id: sessionId,
                sequence: sequenceRef.current,
                timestamp_ms: timestamp,
                image_b64: encoded,
              }),
            );
            sequenceRef.current += 1;
            writeNextFrameSequence(sequenceStorageKey, sequenceRef.current);
          },
          Math.round(1000 / FRAME_RATE),
        );
      };

      socket.onmessage = (message) => {
        try {
          const event = JSON.parse(String(message.data)) as SessionEvent;
          setReceived((count) => count + 1);
          if (event.type === 'measurement') {
            setStream((current) => reduceStreamEvent(current, event));
            setSimulated(Boolean(event.simulated));
            setQualityMessage(
              event.quality.usable
                ? 'Frame passed the movement quality checks.'
                : event.quality.reason || 'Measurement unavailable for this frame.',
            );
          } else if (event.type === 'quality_warning') {
            setStream((current) => reduceStreamEvent(current, event));
            setSimulated(Boolean(event.simulated));
            setQualityMessage(event.message);
          } else if (isVoiceCueEvent(event)) {
            // Captions always update; audio is queued and may be blocked by
            // autoplay rules, in which case the caption is the only output.
            handleVoiceCueRef.current(event);
          } else if (event.type === 'error') {
            setError(`${event.code}: ${event.message}`);
          }
        } catch {
          setError('The vision service returned an unreadable event.');
        }
      };

      socket.onerror = () =>
        setError('Could not connect to the vision service. Check that it is running.');
      socket.onclose = () => {
        if (frameTimer !== undefined) window.clearInterval(frameTimer);
        setConnected(false);
        if (!manualCloseRef.current) {
          setPaused(true);
          setQualityMessage('The stream disconnected. Resume to reconnect the camera.');
          stopActiveCameraStream();
          setCameraStream(null);
        }
        manualCloseRef.current = false;
      };
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(connectTimer);
      if (frameTimer !== undefined) window.clearInterval(frameTimer);
      if (socket && socket.readyState < WebSocket.CLOSING)
        socket.close(1000, 'session screen changed');
      stopVoiceCueAudioRef.current();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [cameraStream, paused, sessionId, streamToken]);

  useEffect(() => {
    if (cameraDisposalTimer !== undefined) window.clearTimeout(cameraDisposalTimer);
    cameraDisposalTimer = undefined;
    return () => {
      // StrictMode replays effects immediately in development; defer disposal
      // one task so the replay can cancel it, while real route changes stop tracks.
      cameraDisposalTimer = window.setTimeout(() => {
        socketRef.current?.close(1000, 'session screen left');
        stopActiveCameraStream();
        cameraDisposalTimer = undefined;
      }, 0);
    };
  }, []);

  async function resumeSession() {
    if (!sessionId || !consentRecordId) {
      setError('Return to Camera Setup and start a new session to reconnect.');
      return;
    }
    setBusy(true);
    setError('');
    let newStream: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error('Camera access is unavailable in this browser.');
      newStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });

      let started;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          started = await api.startSession(sessionId, consentRecordId);
          break;
        } catch (cause) {
          if (!(cause instanceof Error) || !cause.message.includes('Session cannot be started'))
            throw cause;
          if (attempt === 2) throw cause;
          await new Promise((resolve) => window.setTimeout(resolve, 250));
        }
      }
      if (!started?.stream_token)
        throw new Error('The server did not return a session stream token.');

      manualCloseRef.current = false;
      sequenceRef.current += 1;
      writeNextFrameSequence(sequenceStorageKey, sequenceRef.current);
      sessionStartAtRef.current = Math.min(sessionStartAtRef.current, Date.now());
      setActiveCameraStream(newStream);
      setCameraStream(newStream);
      setStreamToken(started.stream_token);
      setPaused(false);
      setQualityMessage('Resuming camera stream…');
      newStream = null;
    } catch (cause) {
      newStream?.getTracks().forEach((track) => track.stop());
      setError(cause instanceof Error ? cause.message : 'Could not resume the session.');
    } finally {
      setBusy(false);
    }
  }

  function pauseSession() {
    manualCloseRef.current = true;
    setPaused(true);
    setConnected(false);
    setQualityMessage('Session paused. Camera stopped; resume when ready.');
    stopActiveCameraStream();
    setCameraStream(null);
    const socket = socketRef.current;
    if (socket && socket.readyState < WebSocket.CLOSING)
      socket.close(1000, 'patient paused session');
  }

  async function endSession() {
    if (!sessionId) return;
    setBusy(true);
    setError('');
    try {
      await api.completeSession(sessionId);
      manualCloseRef.current = true;
      socketRef.current?.close(1000, 'session completed');
      stopActiveCameraStream();
      setCameraStream(null);
      // This is now the newest completed session; navigation should open it.
      refreshSessionLinks();
      navigate(`/sessions/${sessionId}/result`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not end the session.');
    } finally {
      setBusy(false);
    }
  }

  /** Stop early: the session becomes `aborted` and produces no result or summary. */
  async function abortSession() {
    if (!sessionId) return;
    setBusy(true);
    setAborting(true);
    setError('');
    try {
      await api.abortSession(sessionId);
      manualCloseRef.current = true;
      socketRef.current?.close(1000, 'session aborted');
      stopActiveCameraStream();
      setCameraStream(null);
      refreshSessionLinks();
      navigate('/home');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not end the session.');
    } finally {
      setBusy(false);
      setAborting(false);
    }
  }

  if (!sessionId || !routeState.streamToken) {
    return (
      <section className="card" aria-labelledby="live-heading">
        <h1 id="live-heading" className="font-display">
          Live session
        </h1>
        <StateMessage kind="empty" title="No active session">
          Start a session from Camera Setup to open a protected live stream.
        </StateMessage>
        <Link className="button-link" to="/setup">
          Go to Camera Setup
        </Link>
      </section>
    );
  }

  const latest = stream.latest;
  // Live display rounds to whole degrees; the stored session result keeps one decimal place.
  const angle = latest
    ? Math.round(latest.projected_angle_deg ?? latest.projected_knee_angle_deg)
    : null;
  const sessionPhase = paused ? 'paused' : connected ? 'streaming' : 'connecting';

  return (
    <div className="screen-stack">
      <PageHeader
        eyebrow="Session capture"
        title="Live session"
        description="Review live movement estimates and recording quality while the session is active."
        icon={<Video className="size-5" aria-hidden="true" />}
        badge={<SimulatedBadge source={simulated ? 'simulated' : 'live'} />}
      />
      <PageSection
        kicker="Recording"
        title="Session measurements"
        lead="Angles are projected 2D estimates from one camera view, not clinical measurements."
      >
        <section className="card" aria-labelledby="live-heading">
          <div className="screen-title-row">
            <h3 id="live-heading" className="font-display">
              5. Live session
            </h3>
            <SimulatedBadge source={simulated ? 'simulated' : 'live'} />
          </div>
          <p className="screen-intro">
            Watch the live measurement state, repetitions and data quality. Angles are projected 2D
            estimates — never a clinical measurement.
          </p>
          <div className="sess-card flex flex-wrap items-center gap-2 !py-3">
            <Radio className="size-5 text-primary" aria-hidden="true" />
            <span className="text-sm font-semibold">Session state:</span>
            <StatusPill
              tone={
                sessionPhase === 'paused'
                  ? 'warn'
                  : sessionPhase === 'streaming'
                    ? 'good'
                    : 'neutral'
              }
            >
              {sessionPhase === 'streaming'
                ? 'Streaming'
                : sessionPhase === 'paused'
                  ? 'Paused'
                  : 'Connecting'}
            </StatusPill>
            <span className="text-sm font-semibold">Quality:</span>
            {latest?.quality.usable ? (
              <StatusPill tone="good">usable frame</StatusPill>
            ) : (
              <StatusPill tone="neutral">not measured yet</StatusPill>
            )}
            {simulated ? (
              <span className="sess-sim">
                <FlaskConical className="size-4" aria-hidden="true" />
                Simulated
              </span>
            ) : null}
          </div>
          <p className="meta">
            Session {sessionId} · {protocolName}
          </p>

          {error ? (
            <StateMessage kind="error" title="Vision service issue">
              {error}
            </StateMessage>
          ) : null}

          <div className="sess-live-layout motion-stagger">
            <div>
              <div className="sess-frame">
                <div className="sess-chip-row">
                  <span className="sess-chip" data-tone={cameraStream ? 'good' : 'idle'}>
                    {cameraStream ? <Video aria-hidden="true" /> : <VideoOff aria-hidden="true" />}
                    {cameraStream ? 'Camera on' : 'Camera off'}
                  </span>
                  {simulated ? <span className="sess-chip">SIMULATED</span> : null}
                </div>
                <div className="camera-preview">
                  {cameraStream ? (
                    <video
                      ref={videoRef}
                      autoPlay
                      muted
                      playsInline
                      aria-label="Live camera preview"
                      onLoadedMetadata={(event) =>
                        setVideoSize({
                          width: event.currentTarget.videoWidth,
                          height: event.currentTarget.videoHeight,
                        })
                      }
                    />
                  ) : (
                    <div className="camera-placeholder">
                      Camera is off while this session is paused.
                    </div>
                  )}
                  {showOverlay && latest ? (
                    <PoseOverlay
                      landmarks={latest.landmarks}
                      usable={latest.quality.usable}
                      landmarkNames={landmarkNames}
                      segmentLabels={segmentLabels}
                      videoSize={videoSize}
                      state={latest.state}
                      band={routeState.protocolBands ?? null}
                    />
                  ) : null}
                </div>
                <div className="sess-legend" aria-label="Pose overlay legend">
                  <span>
                    <i aria-hidden="true" /> Joint marker
                  </span>
                  <span>
                    <i className="line" aria-hidden="true" /> Limb segment
                  </span>
                  <span>
                    <i className="arc" aria-hidden="true" /> Angle (estimate)
                  </span>
                  {routeState.protocolBands ? (
                    <span>
                      <i className="zone" aria-hidden="true" /> Shaded = target range
                    </span>
                  ) : null}
                </div>
              </div>
              <p className="meta">
                Live preview only. The overlay draws the three catalog landmarks for the
                {exercise?.name ?? 'assigned exercise'} from the live stream when the engine has a
                usable frame, and stays hidden until then. Angles are projected 2D estimates — not a
                clinical measurement.
              </p>
              <div className="button-row">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowOverlay((value) => !value)}
                  aria-pressed={!showOverlay}
                >
                  {showOverlay ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  {showOverlay ? 'Hide pose overlay' : 'Show pose overlay'}
                </Button>
              </div>
            </div>

            <div className="sess-hud" aria-live="polite">
              <div className="metric-card sess-hud-hero">
                <span className="metric-label">Projected {jointLabel} angle estimate</span>
                <span className="metric-value">
                  {latest?.quality.usable && angle !== null ? angle : '—'}
                  <small>°</small>
                </span>
                <span className="meta">
                  2D estimate from one camera view — not a clinical angle
                </span>
              </div>
              <div className="sess-hud-pair">
                <div className="metric-card">
                  <span className="metric-label">Repetitions counted</span>
                  <span className="metric-value">{latest?.rep_count ?? 0}</span>
                </div>
                <div className="metric-card">
                  <span className="metric-label">Movement state</span>
                  <span className="metric-value">
                    {latest?.quality.usable ? latest.state.replace(/_/g, ' ') : '—'}
                  </span>
                </div>
              </div>
              <div className="notice quality-status" role="status">
                <strong>Movement quality</strong>
                <span>{qualityMessage}</span>
                {latest?.quality.usable && latest.quality.confidence !== null && (
                  <span className="meta">
                    Landmark confidence: {Math.round(latest.quality.confidence * 100)}%
                  </span>
                )}
              </div>
              <div className="notice voice-status" role="status" aria-live="polite">
                <strong>Voice guidance</strong>
                <span>{voiceCue ? voiceCue.text : 'Waiting for the first cue…'}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => {
                    if (!voiceMuted) stopVoiceCueAudio();
                    setVoiceMuted((muted) => !muted);
                  }}
                  aria-pressed={voiceMuted}
                >
                  {voiceMuted ? 'Unmute voice' : 'Mute voice'}
                </Button>
              </div>
              {simulated && <p className="simulated-label">SIMULATED fixture inference</p>}
              {stream.warnings.length ? (
                <div className="warning-list" role="status">
                  {stream.warnings.slice(-3).map((warning) => (
                    <p key={warning.sequence}>
                      <StatusPill tone="warn">Quality warning</StatusPill> {warning.message} (seq{' '}
                      {warning.sequence})
                    </p>
                  ))}
                </div>
              ) : null}
              <p className="meta">
                Frames are sampled at up to {FRAME_RATE} per second and sent for live processing.
                Raw video is not stored. Events received: {received} · last accepted sequence:{' '}
                {stream.lastSequence}
              </p>

              <div className="sess-actions session-controls">
                {paused ? (
                  <Button
                    variant="confirm"
                    size="lg"
                    disabled={busy}
                    onClick={resumeSession}
                    type="button"
                  >
                    <Play aria-hidden="true" />
                    {busy ? 'Reconnecting…' : 'Resume session'}
                  </Button>
                ) : (
                  <Button
                    variant="caution"
                    size="lg"
                    disabled={busy}
                    onClick={pauseSession}
                    type="button"
                  >
                    <Pause aria-hidden="true" />
                    Pause session
                  </Button>
                )}
                <Button
                  variant="critical"
                  size="lg"
                  disabled={busy}
                  onClick={() => setEndConfirmOpen(true)}
                  aria-haspopup="dialog"
                  type="button"
                >
                  <Square aria-hidden="true" />
                  {busy && !aborting ? 'Saving…' : 'End session'}
                </Button>
                {/* Only a stored session can be aborted on the server. */}
                {isUuid(sessionId) ? (
                  <Button
                    variant="outline"
                    size="lg"
                    disabled={busy}
                    onClick={() => setAbortConfirmOpen(true)}
                    aria-haspopup="dialog"
                    type="button"
                  >
                    <XCircle aria-hidden="true" />
                    {aborting ? 'Stopping…' : 'Stop without a result'}
                  </Button>
                ) : null}
                <Dialog open={abortConfirmOpen} onOpenChange={setAbortConfirmOpen}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Stop this session without a result?</DialogTitle>
                      <DialogDescription>
                        The camera stops and this session is marked as stopped early. It produces no
                        result, summary or comparison and cannot be resumed. The session itself
                        stays listed as stopped early.
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose asChild>
                        <Button type="button" variant="outline">
                          Keep recording
                        </Button>
                      </DialogClose>
                      <Button
                        type="button"
                        variant="critical"
                        onClick={() => {
                          setAbortConfirmOpen(false);
                          void abortSession();
                        }}
                      >
                        Stop without a result
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                <Dialog open={endConfirmOpen} onOpenChange={setEndConfirmOpen}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>End capture?</DialogTitle>
                      <DialogDescription>
                        The camera stops and the session is completed. You can review the result
                        afterwards.
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose asChild>
                        <Button type="button" variant="outline">
                          Cancel
                        </Button>
                      </DialogClose>
                      <Button
                        type="button"
                        variant="critical"
                        onClick={() => {
                          setEndConfirmOpen(false);
                          void endSession();
                        }}
                      >
                        End capture
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
              {paused ? (
                <p className="meta">
                  <StatusPill tone="warn">Paused</StatusPill> Resume is a deliberate user action; no
                  frames are processed while paused.
                </p>
              ) : null}
            </div>
          </div>
        </section>
      </PageSection>
    </div>
  );
}
