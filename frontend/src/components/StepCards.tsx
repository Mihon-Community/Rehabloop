import { Link } from 'react-router-dom';
import { ArrowRight, Camera, ClipboardList, FileText } from '@/components/icon';
import { Badge } from '@/components/base';
import { latestResultPath, useSessionLinks } from '@/features/sessions/sessionLinks';

interface Step {
  number: string;
  title: string;
  description: string;
  to: string;
  action: string;
  icon: typeof ClipboardList;
}

/** Guided next steps for the patient overview. No completion is claimed. */
export function StepCards({
  protocolId,
  cameraMode,
}: {
  protocolId: string;
  cameraMode: 'review' | 'camera';
}) {
  // The signed-in patient's own newest result; the fixture only in demo mode.
  const resultPath = latestResultPath(useSessionLinks());
  const steps: Step[] = [
    {
      number: '01',
      title: 'Review the protocol',
      description: 'Read the prescribed exercise and stop instructions before anything starts.',
      to: `/protocols/${protocolId}`,
      action: 'Open protocol',
      icon: ClipboardList,
    },
    {
      number: '02',
      title: 'Set up the camera',
      description: 'Check consent, framing and lighting. Camera access is optional.',
      to: '/setup',
      action: cameraMode === 'camera' ? 'Continue setup' : 'View setup',
      icon: Camera,
    },
    {
      number: '03',
      title: 'See the result',
      description: 'Review recorded measurements and what to take to your next visit.',
      to: resultPath,
      action: 'View latest result',
      icon: FileText,
    },
  ];

  return (
    <section aria-labelledby="steps-heading">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id="steps-heading" className="mt-0">
          Your three steps
        </h2>
        <Badge variant="outline">Guided overview</Badge>
      </div>
      <ol className="grid gap-3 sm:grid-cols-3 motion-stagger">
        {steps.map((step) => (
          <li key={step.number} className="card card-interactive flex h-full flex-col">
            <div className="mb-3 flex items-center justify-between">
              <span className="icon-chip">
                <step.icon className="size-5" aria-hidden="true" />
              </span>
              <span className="font-display text-2xl leading-none font-extrabold tracking-tight text-[var(--primary)] tabular-nums opacity-40">
                {step.number}
              </span>
            </div>
            <h3 className="font-display mt-0 text-base font-bold tracking-tight">{step.title}</h3>
            <p className="mb-4 flex-1 text-sm text-[var(--muted-foreground)]">{step.description}</p>
            <Link
              to={step.to}
              className="group inline-flex min-h-11 items-center gap-1 self-start rounded-full text-sm font-semibold text-[var(--primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:outline-none"
            >
              {step.action} <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
