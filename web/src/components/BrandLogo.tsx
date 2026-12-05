export function BrandLogo({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
    >
      <rect width="64" height="64" rx="16" fill="#0f172a" />
      <rect x="2" y="2" width="60" height="60" rx="14" stroke="#334155" strokeWidth="2" />
      <path d="M23 30L19 11C18.5 8.8 21.2 7.5 22.8 9.2L29 27" fill="#6366f1" />
      <path d="M41 30L45 11C45.5 8.8 42.8 7.5 41.2 9.2L35 27" fill="#22d3ee" />
      <polygon
        points="32,24 20,33 24,48 32,53 40,48 44,33"
        fill="#1e293b"
        stroke="#38bdf8"
        strokeWidth="2"
      />
      <polygon points="32,24 20,33 32,39" fill="#6366f1" fillOpacity="0.8" />
      <polygon points="32,24 44,33 32,39" fill="#22d3ee" fillOpacity="0.8" />
      <path
        d="M29 43L32 45.5L35 43"
        stroke="#f8fafc"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
