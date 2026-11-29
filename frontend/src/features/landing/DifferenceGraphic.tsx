/* Small decorative graphics for the "why it is different" points. aria-hidden:
   each point's meaning is fully in its heading and text. */
export function DifferenceGraphic({ id }: { id: string }) {
  const common = {
    viewBox: '0 0 120 56',
    className: 'diff-art',
    fill: 'none',
    'aria-hidden': true,
    focusable: false,
  } as const;
  switch (id) {
    case 'numbers':
      return (
        <svg {...common}>
          <rect
            x="6"
            y="8"
            width="48"
            height="40"
            rx="8"
            fill="var(--accent)"
            stroke="var(--border)"
          />
          <text
            x="30"
            y="35"
            textAnchor="middle"
            fontSize="16"
            fontWeight="700"
            fill="var(--primary)"
          >
            72°
          </text>
          <rect
            x="66"
            y="8"
            width="48"
            height="40"
            rx="8"
            stroke="var(--border)"
            strokeDasharray="4 4"
          />
          <path
            d="M74 40 L106 16"
            stroke="var(--muted-foreground)"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'gaps':
      return (
        <svg {...common}>
          <path
            d="M6 38 C20 10 34 10 46 26"
            stroke="var(--chart-1)"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M46 26 H72"
            stroke="var(--border)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="2 6"
          />
          <path
            d="M72 26 C86 46 100 46 114 18"
            stroke="var(--chart-1)"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'clinician':
      return (
        <svg {...common}>
          <rect x="8" y="14" width="104" height="8" rx="4" fill="var(--muted-bg)" />
          <rect x="34" y="14" width="46" height="8" rx="4" fill="var(--chart-1)" opacity="0.4" />
          <circle
            cx="34"
            cy="18"
            r="6"
            fill="var(--card)"
            stroke="var(--chart-1)"
            strokeWidth="2"
          />
          <circle
            cx="80"
            cy="18"
            r="6"
            fill="var(--card)"
            stroke="var(--chart-1)"
            strokeWidth="2"
          />
          <rect x="8" y="36" width="22" height="10" rx="5" fill="var(--accent)" />
          <rect x="34" y="36" width="22" height="10" rx="5" fill="var(--accent)" />
          <text x="64" y="44" fontSize="10" fontWeight="700" fill="var(--muted-foreground)">
            v3
          </text>
        </svg>
      );
    case 'privacy':
      return (
        <svg {...common}>
          <rect
            x="10"
            y="10"
            width="52"
            height="36"
            rx="6"
            stroke="var(--border)"
            strokeWidth="2"
          />
          <path d="M16 40 L56 16" stroke="var(--danger)" strokeWidth="3" strokeLinecap="round" />
          <rect
            x="80"
            y="22"
            width="26"
            height="20"
            rx="4"
            fill="var(--accent)"
            stroke="var(--primary)"
            strokeWidth="2"
          />
          <path d="M86 22 v-5 a7 7 0 0 1 14 0 v5" stroke="var(--primary)" strokeWidth="2" />
        </svg>
      );
    case 'pipeline':
      return (
        <svg {...common}>
          {[0, 1, 2].map((i) => (
            <g key={i}>
              <rect
                x={6 + i * 40}
                y="16"
                width="32"
                height="24"
                rx="6"
                fill="var(--accent)"
                stroke="var(--border)"
              />
              {i < 2 ? (
                <path
                  d={`M${38 + i * 40} 28 H${46 + i * 40}`}
                  stroke="var(--primary)"
                  strokeWidth="2"
                />
              ) : null}
            </g>
          ))}
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="8" y="10" width="104" height="14" rx="4" fill="var(--muted-bg)" />
          <rect x="8" y="32" width="104" height="14" rx="4" fill="var(--muted-bg)" />
          {[24, 52, 80].map((x) => (
            <g key={x}>
              <circle cx={x} cy="17" r="3.5" fill="var(--chart-1)" />
              <circle cx={x} cy="39" r="3.5" fill="var(--chart-2)" />
              <path d={`M${x} 21 V35`} stroke="var(--border)" strokeDasharray="2 3" />
            </g>
          ))}
        </svg>
      );
  }
}
