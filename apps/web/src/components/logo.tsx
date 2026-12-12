/**
 * Logo oficial de Go-SCM (public/brand), vectorizado desde el activo de marca. En fondos
 * oscuros se usa la variante con el "GO" en blanco.
 */
export function GoScmLogo({
  dark = true,
  className = 'h-6 w-auto',
}: {
  dark?: boolean;
  className?: string;
}) {
  return (
    <img
      src={dark ? '/brand/goscm-dark.svg' : '/brand/goscm.svg'}
      alt="Go-SCM"
      width={104}
      height={23}
      className={className}
    />
  );
}

/** Marca de la app: logo de Go-SCM y el nombre del producto. */
export function Logo() {
  return (
    <span className="flex items-end gap-2">
      <GoScmLogo className="h-6 w-auto" />
      <span className="text-lg font-semibold leading-none tracking-tight text-white">track</span>
    </span>
  );
}
