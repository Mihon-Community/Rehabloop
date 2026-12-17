import type {
  ApiErrorBody,
  AssignedPatientsResponse,
  FollowUpOverview,
  Exercise,
  RepEventsResponse,
  ReviewRecord,
  SharedRecordsResponse,
  ShareResponse,
  CreateProtocolRequest,
  ProgressResponse,
  Profile,
  Protocol,
  SessionSummary,
  SummaryPayload,
  UpdateProtocolRequest,
} from '../types';
import { getLocalDemoToken } from './auth';
import { getSupabase } from './supabase';

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000';

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: ApiErrorBody,
  ) {
    super(body.detail ?? `API error ${status}`);
    this.name = 'ApiError';
  }
}

/** Window event raised when the API rejects a credential the browser still holds. */
export const SESSION_REJECTED_EVENT = 'rehabloop:session-rejected';

function notifySessionRejected(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SESSION_REJECTED_EVENT));
}

/**
 * Several screens and the navigation load the same data on one page view, so
 * identical GETs made close together share one request and its result for a
 * few seconds. The key includes the caller's token, so accounts never share
 * responses; any write clears the cache so nothing stale is shown after it.
 */
const GET_REUSE_MS = 3000;
const recentGets = new Map<string, { at: number; value: Promise<unknown> }>();

export function clearRequestCache(): void {
  recentGets.clear();
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET') {
    recentGets.clear();
    try {
      const response = await send(path, init);
      return (await response.json()) as T;
    } finally {
      recentGets.clear();
    }
  }
  const token = await currentToken();
  const key = `${token ?? 'anonymous'} ${path}`;
  const now = Date.now();
  let entry = recentGets.get(key);
  if (!entry || now - entry.at > GET_REUSE_MS) {
    const value = send(path, init, token).then((response) => response.json() as Promise<unknown>);
    entry = { at: now, value };
    recentGets.set(key, entry);
    // Failures are never reused: the next caller retries.
    value.catch(() => {
      if (recentGets.get(key)?.value === value) recentGets.delete(key);
    });
  }
  // Each caller gets its own copy, so one screen cannot mutate another's data.
  return structuredClone(await entry.value) as T;
}

/** Same auth and error handling as `request`, for non-JSON bodies (markdown). */
async function requestText(path: string, init?: RequestInit): Promise<string> {
  const response = await send(path, init);
  return response.text();
}

export async function currentToken(): Promise<string | null> {
  const supabase = await getSupabase();
  const { data } = supabase ? await supabase.auth.getSession() : { data: { session: null } };
  return data.session?.access_token ?? getLocalDemoToken() ?? null;
}

async function send(path: string, init?: RequestInit, token?: string | null): Promise<Response> {
  const accessToken = token === undefined ? await currentToken() : token;
  const headers = new Headers(init?.headers);
  headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);

  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });
  if (!response.ok) {
    let body: ApiErrorBody = { detail: `Request failed (${response.status})` };
    try {
      body = (await response.json()) as ApiErrorBody;
    } catch {
      /* keep the fallback message */
    }
    // Only a request that carried a credential can have "expired". Presentation
    // only: the backend stays the authority on what any caller may do.
    if (response.status === 401 && accessToken) notifySessionRejected();
    throw new ApiError(response.status, body);
  }
  return response;
}

/**
 * Fetch a cached cue MP3 with the session bearer token and return a local
 * object URL. The backend requires that header, so a bare <audio> element
 * (which cannot send it) would receive the HTML error page instead.
 */
async function fetchCueAudioBlob(audioUrl: string): Promise<Blob | null> {
  const token = await currentToken();
  if (!token) return null;
  const url = new URL(audioUrl, BASE_URL).toString();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'include',
  });
  if (!response.ok) return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.startsWith('audio/')) return null;
  return response.blob();
}

export async function fetchCueAudioObjectUrl(audioUrl: string): Promise<string | null> {
  const blob = await fetchCueAudioBlob(audioUrl);
  return blob ? URL.createObjectURL(blob) : null;
}

/**
 * Fetch one whitelisted cue's MP3 bytes for preloading at session start.
 * The URL shape matches the audio_url the backend puts on voice_cue
 * events (/api/v1/sessions/{id}/voice/{cue_id}); the route validates the
 * cue id against its fixed whitelist and 404s unknown ids.
 */
export async function fetchCueAudioBytes(
  sessionId: string,
  cueId: string,
): Promise<ArrayBuffer | null> {
  const blob = await fetchCueAudioBlob(`/api/v1/sessions/${sessionId}/voice/${cueId}`);
  return blob ? blob.arrayBuffer() : null;
}

export const api = {
  health: () => request<{ status: string; storage_mode?: 'memory' | 'supabase' }>('/api/v1/health'),
  me: () => request<Profile>('/api/v1/me'),
  myProtocols: () => request<Protocol[]>('/api/v1/patients/me/protocols'),
  // PROPOSED: read-only exercise catalog (docs/api_contract.md, pending review).
  getExercises: () => request<Exercise[]>('/api/v1/exercises'),
  // PROPOSED: a patient's active protocols, for the patient or an assigned clinician.
  patientProtocols: (patientId: string) =>
    request<Protocol[]>(`/api/v1/patients/${patientId}/protocols`),
  createSession: (protocolId: string) =>
    request<SessionSummary>('/api/v1/sessions', {
      method: 'POST',
      body: JSON.stringify({ protocol_id: protocolId }),
    }),
  startSession: (sessionId: string, consentRecordId: string) =>
    request<SessionSummary>(`/api/v1/sessions/${sessionId}/start`, {
      method: 'POST',
      body: JSON.stringify({ consent_record_id: consentRecordId, camera_checks_passed: true }),
    }),
  completeSession: (sessionId: string) =>
    request<SessionSummary>(`/api/v1/sessions/${sessionId}/complete`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getSession: (id: string) => request<SessionSummary>(`/api/v1/sessions/${id}`),
  progress: (patientId: string) =>
    request<ProgressResponse>(`/api/v1/patients/${patientId}/progress`),
  createProtocol: (body: CreateProtocolRequest) =>
    request<Protocol>('/api/v1/protocols', { method: 'POST', body: JSON.stringify(body) }),
  updateProtocol: (protocolId: string, body: UpdateProtocolRequest) =>
    request<Protocol>(`/api/v1/protocols/${protocolId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  createSummary: (id: string) =>
    request<SummaryPayload>(`/api/v1/sessions/${id}/summary`, { method: 'POST' }),
  // PROPOSED endpoints (docs/api_contract.md, pending review).
  abortSession: (sessionId: string) =>
    request<SessionSummary>(`/api/v1/sessions/${sessionId}/abort`, { method: 'POST' }),
  assignedPatients: () => request<AssignedPatientsResponse>('/api/v1/clinicians/me/patients'),
  followUpOverview: () => request<FollowUpOverview>('/api/v1/clinicians/me/follow-up'),
  repEvents: (sessionId: string) =>
    request<RepEventsResponse>(`/api/v1/sessions/${sessionId}/rep-events`),
  reviewRecord: (sessionId: string) =>
    request<ReviewRecord>(`/api/v1/sessions/${sessionId}/review-record`),
  shareSession: (sessionId: string) =>
    request<ShareResponse>(`/api/v1/sessions/${sessionId}/share`, { method: 'POST' }),
  sharedRecords: () => request<SharedRecordsResponse>('/api/v1/clinicians/me/shared-records'),
  markShareViewed: (sessionId: string) =>
    request<{ session_id: string; viewed: boolean }>(`/api/v1/sessions/${sessionId}/share/viewed`, {
      method: 'POST',
    }),
  reviewRecordMarkdown: (sessionId: string) =>
    requestText(`/api/v1/sessions/${sessionId}/review-record?format=markdown`),
};

/** The backend accepts a short-lived session token here, never the user JWT. */
export function sessionStreamUrl(sessionId: string, token: string): string {
  const wsBase = BASE_URL.replace(/^http/, 'ws');
  return `${wsBase}/api/v1/sessions/${sessionId}/stream?token=${encodeURIComponent(token)}`;
}
