export function BrandLogo({ size = 28 }: { size?: number }) {
  return (
    <img
      src="/logo.png"
      alt="NedShell"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="shrink-0 rounded-md object-contain"
    />
  );
}
