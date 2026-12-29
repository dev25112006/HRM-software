import Image from 'next/image';

/** Platform-level People Pilot logo. Keep the supplied transparent artwork intact. */
export function BrandLogo({
  className = '',
  label = true,
  priority = false,
}: {
  className?: string;
  label?: boolean;
  priority?: boolean;
}) {
  return (
    <span
      className={`relative inline-block shrink-0 ${className}`}
      aria-label={label ? 'People Pilot — HRM & Payroll' : undefined}
      role={label ? 'img' : undefined}
    >
      <Image
        src="/brand/people-pilot-logo.png"
        alt=""
        width={1544}
        height={442}
        priority={priority}
        sizes="(max-width: 768px) 180px, 240px"
        className="block h-full w-full object-contain"
      />
    </span>
  );
}

/** Icon-only mark extracted from the existing product wordmark for compact navigation. */
export function BrandMark({ className = '', priority = false }: { className?: string; priority?: boolean }) {
  return (
    <span className={`relative inline-block shrink-0 ${className}`} role="img" aria-label="People Pilot">
      <Image
        src="/brand/people-pilot-mark.png"
        alt=""
        width={318}
        height={235}
        priority={priority}
        sizes="32px"
        className="block h-full w-full object-contain"
      />
    </span>
  );
}
