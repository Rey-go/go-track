/** Marca de go-track: la "G" de Go-SCM con la barra ámbar del track. */
export function LogoMark({ className = 'size-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden>
      <rect width="512" height="512" rx="112" fill="#12305a" />
      <path
        d="M352 160A136 136 0 1 0 392 256"
        fill="none"
        stroke="#fff"
        strokeWidth="56"
        strokeLinecap="round"
      />
      <path d="M290 256h102" stroke="#f5a623" strokeWidth="56" strokeLinecap="round" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <LogoMark />
      <span className="text-lg font-semibold tracking-tight text-white">
        go<span className="text-amber-500">-</span>track
      </span>
    </span>
  );
}
