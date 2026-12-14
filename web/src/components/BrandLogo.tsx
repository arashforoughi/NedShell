interface BrandLogoProps {
  size?: number;
  animated?: boolean;
}

export function BrandLogo({ size = 28, animated = false }: BrandLogoProps) {
  return (
    <span
      style={{ width: size, height: size }}
      className={`relative inline-flex shrink-0 items-center justify-center select-none ${
        animated ? 'nedshell-logo-animated' : ''
      }`}
    >
      <img
        src="/logo.png"
        alt="NedShell"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="shrink-0 rounded-md object-contain"
      />

      {animated && (
        <svg
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className="nedshell-logo-star pointer-events-none absolute -top-1 -right-1 h-4 w-4 overflow-visible"
        >
          <path
            d="M32 6L36.5 23.5L54 28L36.5 32.5L32 50L27.5 32.5L10 28L27.5 23.5L32 6Z"
            fill="#ffffff"
          />
          <circle cx="32" cy="28" r="4" fill="#67e8f9" />
        </svg>
      )}
    </span>
  );
}

interface BrandWordmarkProps {
  size?: 'md' | 'lg';
  showSubtitle?: boolean;
  badge?: string;
}

export function BrandWordmark({
  size = 'md',
  showSubtitle = false,
  badge,
}: BrandWordmarkProps) {
  const titleSize = size === 'lg' ? 'text-[26px]' : 'text-[23px]';
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2 leading-none">
        <span
          className={`font-brand ${titleSize} font-bold tracking-[-0.035em] text-white select-none`}
        >
          Ned
          <span className="nedshell-wordmark-glow bg-gradient-to-r from-[#2CE6F5] via-[#38BDF8] to-[#6C77E0] bg-clip-text text-transparent">
            Shell
          </span>
        </span>
        {badge && (
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono-tech text-[9.5px] font-semibold uppercase tracking-wider text-cyan-300">
            {badge}
          </span>
        )}
      </div>
      {showSubtitle && (
        <p className="font-mono-tech mt-1.5 flex items-center gap-1.5 text-[9.5px] font-medium uppercase tracking-[0.18em] text-slate-400 truncate">
          <span className="font-bold text-[#2CE6F5]">&gt;_</span>
          <span>SSH &amp; Tunnel Workspace</span>
        </p>
      )}
    </div>
  );
}
