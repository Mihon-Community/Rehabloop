import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { SimulatedBadge } from '../../components/SimulatedBadge';
import { StateMessage } from '../../components/StateMessage';
import { Button } from '../../components/base';
import { Download, Printer } from 'lucide-react';
import { FileText } from '@/components/icon';
import { ApiError } from '../../lib/api';
import { isUuid, loadReviewRecord, loadReviewRecordMarkdown } from '../../lib/data';
import { formatSessionDate } from '../../lib/format';
import type { DataSource, ReviewRecord, SessionStatus } from '../../types';
import './sessionRecordPrint.css';

const PRINT_CLASS = 'rl-printing-session-record';

/** `rehabloop-record-<YYYY-MM-DD>-<first 8 of id>.md`, dated by the session's own start. */
function sessionRecordFilename(sessionId: string, startedAt: string | null | undefined) {
  const date = formatSessionDate(startedAt);
  // No stored start time means no date in the name; one is never made up.
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : 'undated';
  return `rehabloop-record-${day}-${sessionId.slice(0, 8)}.md`;
}

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.body?.detail ?? `${fallback} (${error.status}).`;
  return `${fallback}.`;
}

type DownloadState =
  | { phase: 'idle' }
  | { phase: 'working' }
  | { phase: 'done'; filename: string }
  | { phase: 'error'; message: string };

type PrintState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'ready'; record: ReviewRecord; source: DataSource; printed: boolean }
  | { phase: 'unavailable' }
  | { phase: 'error'; message: string };

interface Props {
  sessionId: string;
  status: SessionStatus;
  /** Stored start time; only used to date the file name. */
  startedAt?: string | null;
}

/**
 * Download or print the server's review record for this session
 * (GET /sessions/{id}/review-record). The record is built by the backend from
 * stored data only; it is saved or printed exactly as returned, and nothing is
 * calculated here. Fixture sessions were never stored, so they have no record.
 */
export function SessionRecordActions({ sessionId, status, startedAt }: Props) {
  const [download, setDownload] = useState<DownloadState>({ phase: 'idle' });
  const [print, setPrint] = useState<PrintState>({ phase: 'idle' });
  const stored = isUuid(sessionId);
  const available = stored && status === 'completed';

  // Print once the record has rendered into the print root, then clear the
  // print-only class so a later ordinary page print is unaffected.
  useEffect(() => {
    if (print.phase !== 'ready' || print.printed) return;
    const body = document.body;
    const clear = () => body.classList.remove(PRINT_CLASS);
    body.classList.add(PRINT_CLASS);
    window.addEventListener('afterprint', clear, { once: true });
    try {
      window.print();
    } finally {
      setPrint({ ...print, printed: true });
    }
  }, [print]);

  // Never leave the class behind if the screen unmounts mid-print.
  useEffect(() => () => document.body.classList.remove(PRINT_CLASS), []);

  async function downloadMarkdown() {
    setDownload({ phase: 'working' });
    try {
      const markdown = await loadReviewRecordMarkdown(sessionId);
      const filename = sessionRecordFilename(sessionId, startedAt);
      const url = URL.createObjectURL(
        new Blob([markdown], { type: 'text/markdown;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setDownload({ phase: 'done', filename });
    } catch (error) {
      setDownload({
        phase: 'error',
        message: failureMessage(error, 'The record could not be downloaded'),
      });
    }
  }

  async function preparePrint() {
    setPrint({ phase: 'loading' });
    try {
      const result = await loadReviewRecord(sessionId);
      setPrint(
        result.data
          ? { phase: 'ready', record: result.data, source: result.source, printed: false }
          : { phase: 'unavailable' },
      );
    } catch (error) {
      setPrint({
        phase: 'error',
        message: failureMessage(error, 'The record could not be loaded'),
      });
    }
  }

  return (
    <section className="card" aria-labelledby="session-record-heading">
      <div className="card-chart-head">
        <span className="icon-chip" aria-hidden="true">
          <FileText className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 id="session-record-heading" className="card-chart-title">
            Review record
          </h2>
          <p className="card-chart-meta">
            A dated record of this session&rsquo;s stored measurements for your physiotherapist,
            built by the server from stored data only. It lists values as stored and calculates no
            difference between sessions.
          </p>
        </div>
        {print.phase === 'ready' ? <SimulatedBadge source={print.source} /> : null}
      </div>

      <div className="button-row">
        <Button
          type="button"
          variant="outline"
          disabled={!available || download.phase === 'working'}
          onClick={() => void downloadMarkdown()}
        >
          <Download aria-hidden="true" />
          {download.phase === 'working' ? 'Preparing download…' : 'Download record (.md)'}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!available || print.phase === 'loading'}
          onClick={() => void preparePrint()}
        >
          <Printer aria-hidden="true" />
          {print.phase === 'loading' ? 'Preparing record…' : 'Print record'}
        </Button>
      </div>

      {!stored ? (
        <p className="meta">
          Not available for demonstration sessions: this simulated session was never stored, so
          there is no server record to download or print, and none is generated here.
        </p>
      ) : status !== 'completed' ? (
        <p className="meta">
          A review record exists only for a completed session. This session is {status}.
        </p>
      ) : null}

      {download.phase === 'done' ? (
        <p className="meta" role="status">
          Downloaded as {download.filename}.
        </p>
      ) : null}
      {download.phase === 'error' ? (
        <StateMessage kind="error" title="Record was not downloaded">
          {download.message}
        </StateMessage>
      ) : null}
      {print.phase === 'ready' && print.printed ? (
        <p className="meta" role="status">
          Record sent to the browser&rsquo;s print dialog. Only the record is included in the
          printout.
        </p>
      ) : null}
      {print.phase === 'unavailable' ? (
        <StateMessage kind="empty" title="No stored record could be loaded">
          The server did not return a record for this session, so nothing was printed.
        </StateMessage>
      ) : null}
      {print.phase === 'error' ? (
        <StateMessage kind="error" title="Record was not printed">
          {print.message}
        </StateMessage>
      ) : null}

      {print.phase === 'ready'
        ? createPortal(<PrintableSessionRecord record={print.record} />, document.body)
        : null}
    </section>
  );
}

/** The record laid out for paper, following the server's markdown rendering. */
export function PrintableSessionRecord({ record }: { record: ReviewRecord }) {
  const { context, previous, review_context: review } = record;
  const currentDate = formatSessionDate(context.current_started_at);
  const previousDate = previous ? formatSessionDate(previous.started_at) : 'none';
  return (
    <div className="session-record-print-root" data-testid="session-record-print">
      <h1>RehabLoop session measurement record</h1>
      <p>
        Non-clinical video-session measurements for physiotherapist review. This is not a complete
        physiotherapy record.
      </p>
      <ul>
        <li>Session record ID: {context.session_id}</li>
        <li>Patient record ID: {context.patient_id}</li>
        <li>
          Exercise protocol: {context.protocol.name ?? 'name not recorded'} (version{' '}
          {context.protocol.version})
        </li>
        <li>Current video: {currentDate}</li>
        <li>
          Previous video:{' '}
          {previous
            ? `${previousDate} (session record ID ${previous.session_id})`
            : 'none (no comparable earlier session)'}
        </li>
        <li>
          Storage:{' '}
          {context.persisted
            ? 'saved to the RehabLoop database'
            : 'not saved (temporary in-memory session only)'}
        </li>
        <li>
          Input:{' '}
          {context.simulated
            ? 'SIMULATED (synthetic test input, not a live camera)'
            : 'camera video'}
        </li>
        <li>
          Measurement versions: pose model {context.model_version}, keypoint mapping{' '}
          {context.keypoint_mapping_version}, analytics {context.analytics_version}
        </li>
        <li>Repetitions with stored timing: {record.rep_count_stored}</li>
      </ul>

      <h2>Measurements</h2>
      <table>
        <caption>
          Recorded values exactly as stored. Angles are projected 2D estimates from a single camera
          view.
        </caption>
        <thead>
          <tr>
            <th scope="col">Measure</th>
            <th scope="col">Current video ({currentDate})</th>
            <th scope="col">Previous video ({previousDate})</th>
            <th scope="col">Notes</th>
          </tr>
        </thead>
        <tbody>
          {record.measures.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              <td>{row.current.display}</td>
              <td>{row.previous ? row.previous.display : 'no comparable video'}</td>
              <td>{row.note}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Measurement quality</h2>
      <p>Current video ({currentDate}):</p>
      <ul>
        {record.quality.notes.map((note, index) => (
          <li key={index}>{note}</li>
        ))}
      </ul>
      {previous ? (
        <>
          <p>Previous video ({previousDate}):</p>
          <ul>
            {previous.quality_notes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </>
      ) : null}

      <h2>Review context</h2>
      <p>{review.statement}</p>
      <p>{review.comparison_note}</p>
      <p>{review.clinician_review_note}</p>
      <p>{review.disclaimer}</p>
    </div>
  );
}
