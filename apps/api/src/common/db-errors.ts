/** ¿El error es una violación de unicidad de PostgreSQL sobre esta restricción? */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const cause = (error as { cause?: unknown })?.cause ?? error;
  if (typeof cause !== 'object' || cause === null) return false;
  const pgError = cause as { code?: string; constraint?: string };
  return pgError.code === '23505' && (!constraint || pgError.constraint === constraint);
}
