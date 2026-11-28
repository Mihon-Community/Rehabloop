import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { SimulatedBadge } from '@/components/SimulatedBadge';
import { StateMessage } from '@/components/StateMessage';
import { Badge, Button, Card } from '@/components/base';
import { FileText } from '@/components/icon';
import { ApiError } from '@/lib/api';
import { isUuid, loadReviewRecord, loadReviewRecordMarkdown } from '@/lib/data';
import { formatSessionDate } from '@/lib/format';
import type { DataSource, ReviewRecord } from '@/types';
import '@/styles/review-record-print.css';

const PRINT_CLASS = 'rl-printing-record';

/** `rehabloop-record-<YYYY-MM-DD>-<first 8 chars of id>.md`, dated by the video. */
function reviewRecordFilename(sessionId: string, startedAt: string | null | undefined) {
  const date = formatSessionDate(startedAt);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : 'undated';
  return `rehabloop-record-${day}-${sessionId.slice(0, 8)}.md`;
}

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    return error.body?.detail ?? `${fallback} (${error.status}).`;
  }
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
  /** The session's stored start time, used only to date the file name. */
  startedAt?: string | null;
}

/**
 * Export actions for the latest completed session's review record
 * (GET /sessions/{id}/review-record). The record is built by the server from
 * stored data; this component only saves or prints it as returned — values are
 * shown exactly as each row's `display` string, and nothing is calculated here.
 */
export function ReviewRecordActions({ sessionId, startedAt }: Props) {
  const [download, setDownload] = useState<DownloadState>({ phase: 'idle' });
  const [print, setPrint] = useState<PrintState>({ phase: 'idle' });
  const stored = isUuid(sessionId);

  // Print once the record has rendered into the print root, then clear the
  // print-only class so an ordinary page print is not affected afterwards.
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
      const filename = reviewRecordFilename(sessionId, startedAt);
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
    <Card role="region" aria-labelledby="review-record-heading">
      <div className="card-chart-head flex-wrap">
        <span className="icon-chip" aria-hidden="true">
          <FileText className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 id="review-record-heading" className="card-chart-title">
            Review record
          </h2>
          <p className="card-chart-meta">
            The server&rsquo;s measurement record for the latest completed session (
            {formatSessionDate(startedAt)}), built only from stored data. It lists recorded values
            as stored and calculates no difference between sessions.
          </p>
        </div>
        {print.phase === 'ready' ? <SimulatedBadge source={print.source} /> : null}
      </div>

      {!stored ? (
        <StateMessage kind="empty" title="Not available for demonstration sessions">
          This is a simulated session that was never stored, so there is no server record to
          download or print, and none is generated here.
        </StateMessage>
      ) : (
        <>
          <div className="button-row">
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={download.phase === 'working'}
              onClick={() => void downloadMarkdown()}
            >
              {download.phase === 'working' ? 'Preparing download…' : 'Download record (.md)'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={print.phase === 'loading'}
              onClick={() => void preparePrint()}
            >
              {print.phase === 'loading' ? 'Preparing record…' : 'Print record'}
            </Button>
            <Badge variant="record">{sessionId}</Badge>
          </div>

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
        </>
      )}

      {print.phase === 'ready'
        ? createPortal(<PrintableReviewRecord record={print.record} />, document.body)
        : null}
    </Card>
  );
}

/** The record laid out for paper, mirroring the server's markdown rendering. */
export function PrintableReviewRecord({ record }: { record: ReviewRecord }) {
  const { context, previous, review_context: review } = record;
  const currentDate = formatSessionDate(context.current_started_at);
  const previousDate = previous ? formatSessionDate(previous.started_at) : 'none';
  return (
    <div className="review-record-print-root" data-testid="review-record-print">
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
            : 'not saved (local in-memory session only)'}
        </li>
        <li>
          Input:{' '}
          {context.simulated
            ? 'simulated (synthetic test input, not a live camera)'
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
        <caption className="sr-only">Recorded values, exactly as stored</caption>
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
