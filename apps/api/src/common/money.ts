/**
 * Montos con 2 decimales. Se guardan como numeric en PostgreSQL y viajan como texto ("1500.00")
 * para no perder precisión. Las cuentas en memoria se hacen en centavos enteros: el máximo de
 * numeric(14,2) cabe de sobra en un entero seguro de JavaScript.
 */
const MONEY = /^(-)?(\d+)(?:\.(\d{1,}))?$/;

/** Convierte "1500.5" o "-12.30" a centavos. Redondea si trae más de 2 decimales. */
export function toCents(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const match = MONEY.exec(String(value).trim());
  if (!match) throw new Error(`Monto inválido: ${value}`);
  const [, sign, whole, fraction = ''] = match;
  const padded = (fraction + '000').slice(0, 3);
  const cents = Number(whole) * 100 + Math.round(Number(padded) / 10);
  return sign ? -cents : cents;
}

/** Convierte centavos a texto con 2 decimales. */
export function fromCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Normaliza un monto de la base de datos o del cliente a 2 decimales. */
export function formatMoney(value: string | number | null | undefined): string {
  return fromCents(toCents(value));
}

/** Fecha de hoy (UTC) en formato ISO. */
export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
