import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  Camera,
  Check,
  FileText,
  LockKeyhole,
  Play,
  Video,
  VideoOff,
} from 'lucide-react';
import '../../styles/session.css';
import { useDemo } from '../../app/demoStore';
import { useRouteRemount } from '../../app/RouteRemountContext';
import { SimulatedBadge } from '../../components/SimulatedBadge';
import { PageHeader } from '../../components/PageHeader';
import { PageSection } from '../../components/PageSection';
import { StateMessage } from '../../components/StateMessage';
import { StatusPill } from '../../components/StatusPill';
import { Alert, AlertDescription, AlertTitle, Button } from '../../components/base';
import { inputVariants } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { ApiError, api } from '../../lib/api';
import {
  createCameraConsent,
  setActiveCameraStream,
  stopActiveCameraStream,
} from '../../lib/camera';
import { exerciseTriplet, loadExercises, type Exercise } from '../../lib/data';
import type { Profile, Protocol } from '../../types';

type CameraStatus = 'idle' | 'requesting' | 'ready' | 'denied' | 'unsupported';
type ChecklistKey = 'side' | 'legVisible' | 'stable' | 'light' | 'onePerson';

function checklistFor(
  exercise: Exercise | null | undefined,
  side: 'left' | 'right',
): { key: ChecklistKey; label: string }[] {
  const triplet = exerciseTriplet(exercise, side);
  const names = triplet ? triplet.map(landmarkLabel) : [];
  const joints =
    names.length > 1
      ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
      : (names[0] ?? 'hip, knee and ankle');
  const visibility = exercise?.visibility ?? 'leg';
  return [
    {
      key: 'side',
      label:
        exercise?.camera_view === 'front'
          ? 'Camera is approximately facing the patient'
          : 'Camera is approximately side-on',
    },
    {
      key: 'legVisible',
      label: `${joints} of the selected ${visibility} are in frame`,
    },
    { key: 'stable', label: 'Camera is stable (not handheld)' },
    { key: 'light', label: 'Lighting is even and the limb is not backlit' },
    { key: 'onePerson', label: 'Only one person is in frame' },
  ];
}

function readString(parameters: Record<string, unknown>, key: string): string | undefined {
  const value = parameters[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readNumber(parameters: Record<string, unknown>, key: string): number | undefined {
  const value = parameters[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function landmarkLabel(name: string): string {
  return name.replace(/^(selected_|left_|right_)/, '').replace(/_/g, ' ');
}

const emptyChecks: Record<ChecklistKey, boolean> = {
  side: false,
  legVisible: false,
  stable: false,
  light: false,
  onePerson: false,
};

/** Screen 4 — consent, camera preview, framing checklist and non-camera path. */
export function CameraSetupScreen() {
  const navigate = useNavigate();
  const { setConsentGiven, setSessionId, setCameraMode } = useDemo();
  const videoRef = useRef<HTMLVideoElement>(null);
  const keepStreamOnUnmount = useRef(false);
  const { bump: bumpRouteRemount } = useRouteRemount();
  const remountTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (remountTimerRef.current !== null) window.clearTimeout(remountTimerRef.current);
    },
    [],
  );

  const [profile, setProfile] = useState<Profile | null>(null);
  const [protocols, setProtocols] = useState<Protocol[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [selectedProtocolId, setSelectedProtocolId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [cameraError, setCameraError] = useState('');
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [consent, setConsent] = useState(false);
  const [consentRecordId, setConsentRecordId] = useState('');
  const [checks, setChecks] = useState<Record<ChecklistKey, boolean>>(emptyChecks);
  const [service, setService] = useState<'unknown' | 'checking' | 'available' | 'unavailable'>(
    'unknown',
  );
  const [busy, setBusy] = useState(false);
  const [draftSessionId, setDraftSessionId] = useState('');

  const selectedProtocol = useMemo(
    () => protocols.find((protocol) => protocol.id === selectedProtocolId) ?? null,
    [protocols, selectedProtocolId],
  );
  const protocolSide = selectedProtocol?.parameters.side;
  const side: 'left' | 'right' = protocolSide === 'right' ? 'right' : 'left';
  // Legacy rows have no exercise_type and mean knee extension; an unknown id
  // is a configuration error, not a reason to fall back to a leg triplet.
  const exercise = useMemo<Exercise | null>(() => {
    if (!selectedProtocol) return null;
    const id = readString(selectedProtocol.parameters, 'exercise_type') ?? 'knee_extension';
    return exercises.find((item) => item.id === id) ?? null;
  }, [exercises, selectedProtocol]);
  const landmarkNames = useMemo(
    () => exerciseTriplet(exercise ?? undefined, side),
    [exercise, side],
  );
  const checksPassed = Object.values(checks).every(Boolean);
  const canStart =
    consent &&
    checksPassed &&
    cameraStatus === 'ready' &&
    service !== 'unavailable' &&
    Boolean(selectedProtocol) &&
    Boolean(consentRecordId);

  useEffect(() => {
    let mounted = true;
    Promise.all([api.me(), api.myProtocols()])
      .then(([currentProfile, assignedProtocols]) => {
        if (!mounted) return;
        setProfile(currentProfile);
        setProtocols(assignedProtocols);
        setSelectedProtocolId(assignedProtocols[0]?.id ?? '');
        if (currentProfile.role !== 'patient') {
          setLoadError('Camera sessions can only be started from a patient account.');
        } else if (assignedProtocols.length === 0) {
          setLoadError(
            'There is no active clinician-approved protocol assigned to this account yet.',
          );
        }
      })
      .catch((cause: unknown) => {
        if (!mounted) return;
        setLoadError(
          cause instanceof ApiError && cause.status === 401
            ? 'Sign in before setting up a camera session.'
            : cause instanceof Error
              ? cause.message
              : 'Could not load the assigned protocol.',
        );
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
      if (!keepStreamOnUnmount.current) stopActiveCameraStream();
    };
  }, []);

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

  useEffect(() => {
    if (videoRef.current && cameraStream) videoRef.current.srcObject = cameraStream;
  }, [cameraStream]);

  useEffect(() => {
    setDraftSessionId('');
  }, [selectedProtocolId]);

  async function requestCamera() {
    setCameraError('');
    const secureContext =
      window.isSecureContext || ['localhost', '127.0.0.1'].includes(window.location.hostname);
    if (!secureContext) {
      setCameraStatus('unsupported');
      setCameraError('Camera access needs HTTPS or a local address such as http://localhost.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('unsupported');
      setCameraError(
        'This browser does not provide camera access. Try a current browser on HTTPS or localhost.',
      );
      return;
    }
    if (!profile || profile.role !== 'patient' || !selectedProtocol) {
      setCameraError('A patient account with an assigned active protocol is required.');
      return;
    }
    if (!consent) {
      setCameraError('Read and accept the camera-processing notice first.');
      return;
    }

    setCameraStatus('requesting');
    try {
      const savedConsentId = consentRecordId || (await createCameraConsent(profile.id));
      setConsentRecordId(savedConsentId);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });
      setActiveCameraStream(stream);
      setCameraStream(stream);
      setCameraStatus('ready');
    } catch (cause) {
      setCameraStatus('denied');
      setCameraError(cause instanceof Error ? cause.message : 'Camera permission was not granted.');
    }
  }

  async function checkService() {
    setService('checking');
    try {
      await api.health();
      setService('available');
    } catch {
      setService('unavailable');
    }
  }

  function declineCamera() {
    keepStreamOnUnmount.current = false;
    stopActiveCameraStream();
    setCameraStream(null);
    setCameraStatus('idle');
    setConsent(false);
    setConsentGiven(false);
    setChecks(emptyChecks);
    setCameraMode('review');
    navigate('/home');
  }

  async function startSession() {
    if (!selectedProtocol || !consentRecordId || !checksPassed) return;
    setBusy(true);
    setCameraError('');
    try {
      const draft = draftSessionId
        ? { session_id: draftSessionId }
        : await api.createSession(selectedProtocol.id);
      setDraftSessionId(draft.session_id);
      const started = await api.startSession(draft.session_id, consentRecordId);
      if (!started.stream_token)
        throw new Error('The server did not return a session stream token.');
      // The start response may not echo the original start time on every
      // route; read it back so a remounted live screen keeps frame timestamps
      // monotonic instead of restarting the clock.
      const detail = await api.getSession(started.session_id).catch(() => null);
      const startedAt = started.started_at ?? detail?.started_at ?? new Date().toISOString();

      // Forward the clinician-supplied target band (only when both bounds
      // are actually in this protocol) so the live overlay can shade the
      // target zone. Nothing is invented when they are absent.
      const targetMinDeg = readNumber(selectedProtocol.parameters, 'target_min_deg');
      const targetMaxDeg = readNumber(selectedProtocol.parameters, 'target_max_deg');
      const protocolBands =
        targetMinDeg !== undefined && targetMaxDeg !== undefined
          ? { targetMinDeg, targetMaxDeg }
          : undefined;
      keepStreamOnUnmount.current = true;
      setSessionId(started.session_id);
      navigate(`/sessions/${started.session_id}/live`, {
        state: {
          streamToken: started.stream_token,
          startedAt,
          consentRecordId,
          protocolName: selectedProtocol.protocol_name,
          exerciseType: exercise?.id ?? 'knee_extension',
          side,
          landmarkNames: landmarkNames ?? ['selected_hip', 'selected_knee', 'selected_ankle'],
          protocolBands,
        },
      });
      // Fallback: if the setup route is still mounted after the live route
      // should have committed, remount the route tree. The camera stream lives
      // in the camera module singleton, so the live screen reuses it and gets
      // the same stream token from the location state.
      remountTimerRef.current = window.setTimeout(() => {
        remountTimerRef.current = null;
        bumpRouteRemount();
      }, 1200);
    } catch (cause) {
      setBusy(false);
      setCameraError(cause instanceof Error ? cause.message : 'Could not start the session.');
    } finally {
      setBusy(false);
    }
  }

  const consentDone = consent && Boolean(consentRecordId);
  const cameraDone = cameraStatus === 'ready';
  const steps = [
    { label: 'Consent', done: consentDone },
    { label: 'Camera', done: cameraDone && checksPassed },
    { label: 'Protocol', done: Boolean(selectedProtocol) && canStart },
  ];

  return (
    <div className="screen-stack">
      <PageHeader
        eyebrow="Before your session"
        title="Camera setup"
        description="A few quick checks help the camera see your full leg. You are in control throughout, and you can review saved information without using a camera."
        icon={<Camera className="size-5" aria-hidden="true" />}
        badge={<SimulatedBadge source="simulated" />}
      />

      {loading ? (
        <StateMessage kind="loading" title="Loading your assigned protocol…" />
      ) : loadError && !profile ? (
        <StateMessage kind="error" title="Could not load your profile">
          {loadError}
          <div className="meta">
            <Link to="/sign-in">Go to sign in</Link>
          </div>
        </StateMessage>
      ) : profile?.role !== 'patient' ? (
        <StateMessage kind="error" title="Patient account required">
          {loadError || 'Camera sessions are for patient accounts.'}
          <div className="meta">
            <Link to="/home">Return to patient home</Link>
          </div>
        </StateMessage>
      ) : protocols.length === 0 ? (
        <StateMessage kind="empty" title="No active protocol assigned">
          {loadError || 'No active protocol is assigned yet.'}
          <div className="meta">
            <Link to="/home">Return to patient home</Link>
          </div>
        </StateMessage>
      ) : (
        <>
          <PageSection
            kicker="Step 1"
            title="Privacy and consent"
            lead="Frames are processed only while measurement runs, and only with your consent."
          >
            <ol className="sess-stepper" aria-label="Setup progress">
              {steps.map((step, index) => (
                <li key={step.label} className="sess-step" data-done={step.done}>
                  <span className="sess-step-index" aria-hidden="true">
                    {step.done ? <Check className="size-3.5" /> : index + 1}
                  </span>
                  {step.label}
                  {step.done ? <span className="sr-only"> (complete)</span> : null}
                </li>
              ))}
            </ol>

            <div className="sess-card">
              <div className="sess-card-head">
                <span className="sess-card-num" aria-hidden="true">
                  1
                </span>
                <Camera className="size-5 text-primary" aria-hidden="true" />
                <h2>Privacy first</h2>
              </div>
              <Alert variant="info" icon={<LockKeyhole className="size-5" />}>
                <AlertTitle>Your frames stay with this session</AlertTitle>
                <AlertDescription>
                  Frames are sampled only while measurement runs. Raw video is not stored by
                  default, and no value is shown unless it passes the quality checks.
                </AlertDescription>
              </Alert>

              <h3 className="font-display mt-4 mb-1 text-base font-bold">
                Consent before camera access
              </h3>
              <p>
                If you continue, your camera frames will be sent live to RehabLoop's private vision
                service to estimate movement for this session. Frames are processed transiently and
                are not stored as video. Camera access is optional.
              </p>
              <label className="confirm-check">
                <input
                  type="checkbox"
                  checked={consent}
                  disabled={cameraStatus === 'ready'}
                  onChange={(event) => {
                    setConsent(event.target.checked);
                    setConsentGiven(event.target.checked);
                  }}
                />
                I consent to camera frames being processed for this measurement session.
              </label>
            </div>
          </PageSection>

          <PageSection
            band
            kicker="Step 2"
            title="Check your framing"
            lead={
              exercise
                ? `${exercise.camera_view === 'front' ? 'Facing the camera' : 'Side-on'}, with the full ${exercise.visibility} in view. The checklist updates as the camera sees you.`
                : 'Side-on, with the full leg in view. The checklist updates as the camera sees you.'
            }
          >
            <div className="sess-card">
              <div className="sess-card-head">
                <span className="sess-card-num" aria-hidden="true">
                  2
                </span>
                <h2>Live preview</h2>
              </div>
              <div className="sess-frame">
                <div className="sess-chip-row">
                  <span
                    className="sess-chip"
                    data-tone={cameraStatus === 'ready' ? 'good' : 'idle'}
                  >
                    {cameraStatus === 'ready' ? (
                      <Video aria-hidden="true" />
                    ) : (
                      <VideoOff aria-hidden="true" />
                    )}
                    {cameraStatus === 'ready'
                      ? 'Preview on'
                      : cameraStatus === 'requesting'
                        ? 'Requesting'
                        : 'Preview off'}
                  </span>
                </div>
                <div className="camera-preview">
                  <video ref={videoRef} autoPlay playsInline muted aria-label="Camera preview" />
                  {cameraStatus !== 'ready' ? (
                    <div className="camera-placeholder">
                      <span aria-hidden="true">▣</span>
                      <p>No camera preview. Framing guide below.</p>
                    </div>
                  ) : null}
                </div>
                <div className="sess-legend" aria-label="Pose overlay legend">
                  <span>
                    <i aria-hidden="true" /> Joint marker
                  </span>
                  <span>
                    <i className="line" aria-hidden="true" /> Limb segment (schematic)
                  </span>
                </div>
              </div>
              <div className="button-row">
                <Button
                  type="button"
                  onClick={requestCamera}
                  disabled={!consent || cameraStatus === 'requesting' || cameraStatus === 'ready'}
                >
                  <Camera aria-hidden="true" />
                  {cameraStatus === 'requesting' ? 'Requesting camera…' : 'Allow camera'}
                </Button>
                <Button type="button" variant="outline" onClick={checkService}>
                  <Activity aria-hidden="true" />
                  Check measurement service
                </Button>
              </div>
              {cameraStatus === 'denied' || cameraStatus === 'unsupported' ? (
                <StateMessage kind="error" title="Camera unavailable — plain-language help">
                  {cameraError}
                </StateMessage>
              ) : null}
              {cameraStatus === 'ready' ? (
                <StatusPill tone="good">Camera preview active</StatusPill>
              ) : null}
              {service === 'checking' ? (
                <StateMessage kind="loading" title="Checking measurement service…" />
              ) : null}
              {service === 'available' ? (
                <StatusPill tone="good">Measurement service available</StatusPill>
              ) : null}
              {service === 'unavailable' ? (
                <StateMessage kind="error" title="Measurement service unavailable">
                  Live measurement cannot start. You can review saved reports without a camera, or
                  retry after the service is restored. No value is invented.
                </StateMessage>
              ) : null}

              <h3 className="font-display mt-4 mb-1 text-base font-bold">Framing checklist</h3>
              <p className="meta">
                Confirm each item before starting. Errors are shown as instructions, not codes.
              </p>
              <ul className="sess-checklist motion-stagger">
                {checklistFor(exercise, side).map((item) => (
                  <li key={item.key}>
                    <label>
                      <input
                        type="checkbox"
                        checked={checks[item.key]}
                        onChange={(event) =>
                          setChecks({ ...checks, [item.key]: event.target.checked })
                        }
                      />
                      {item.label}
                    </label>
                  </li>
                ))}
              </ul>
              {consent && !checksPassed ? (
                <p className="meta">
                  Move back until your full leg is visible; then re-check the list.
                </p>
              ) : null}
            </div>
          </PageSection>

          <PageSection
            kicker="Step 3"
            title="Choose the protocol and start"
            lead="A session starts only when consent, the camera and every framing check are in place."
          >
            <div className="sess-card">
              <div className="sess-card-head">
                <span className="sess-card-num" aria-hidden="true">
                  3
                </span>
                <h2>Protocol</h2>
              </div>
              <div className="form-stack">
                <Label htmlFor="assigned-protocol">Assigned protocol</Label>
                <select
                  id="assigned-protocol"
                  className={inputVariants({ className: 'sess-select' })}
                  value={selectedProtocolId}
                  onChange={(event) => setSelectedProtocolId(event.target.value)}
                  disabled={cameraStatus === 'ready'}
                >
                  {protocols.map((protocol) => (
                    <option key={protocol.id} value={protocol.id}>
                      {protocol.protocol_name} (version {protocol.version})
                    </option>
                  ))}
                </select>
              </div>

              {selectedProtocol && (
                <div className="sess-protocol protocol-summary">
                  <strong>{selectedProtocol.protocol_name}</strong>
                  <span>Protocol version {selectedProtocol.version}</span>
                  <span>
                    Selected side: {typeof protocolSide === 'string' ? protocolSide : 'as assigned'}
                  </span>
                  <span>
                    Target repetitions:{' '}
                    {String(selectedProtocol.parameters.target_reps ?? 'as assigned')}
                  </span>
                </div>
              )}

              {cameraError && cameraStatus === 'ready' && (
                <p className="error-message" role="alert">
                  {cameraError}
                </p>
              )}

              <div className="sess-actions mt-4">
                <Button
                  type="button"
                  variant="confirm"
                  size="lg"
                  disabled={!canStart || busy}
                  onClick={startSession}
                >
                  <Play aria-hidden="true" />
                  {busy ? 'Starting session…' : 'Start measurement session'}
                </Button>
                <Button type="button" variant="outline" size="lg" onClick={declineCamera}>
                  <FileText aria-hidden="true" />
                  Continue without camera — review saved report
                </Button>
                <Link className="button-link" to="/home">
                  Cancel
                </Link>
              </div>
              {!canStart && consent ? (
                <p className="meta">
                  Start requires consent, an active camera preview, all framing checks and an
                  available measurement service.
                </p>
              ) : null}
            </div>
          </PageSection>
        </>
      )}
    </div>
  );
}
