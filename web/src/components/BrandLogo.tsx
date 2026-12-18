interface BrandLogoProps {
  size?: number;
  animated?: boolean;
}

export function BrandLogo({ size = 28, animated = false }: BrandLogoProps) {
  return (
    <span
      style={{ width: size, height: size }}
      className="relative inline-flex shrink-0 items-center justify-center select-none"
    >
      {animated && (
        <span
          aria-hidden="true"
          className="nedshell-logo-glow pointer-events-none absolute -inset-1 rounded-full"
        />
      )}
      <img
        src="/logo.png"
        alt="NedShell"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className={`relative z-10 shrink-0 object-contain ${
          animated ? 'nedshell-logo-animated' : ''
        }`}
      />
    </span>
  );
}
