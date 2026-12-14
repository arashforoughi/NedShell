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
