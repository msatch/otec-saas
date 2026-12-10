/** Chilean RUT utilities. */

export function cleanRut(input: string): string {
  return input.replace(/[^0-9kK]/g, '').toUpperCase();
}

export function computeDv(body: string): string {
  let sum = 0;
  let mul = 2;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += Number(body[i]) * mul;
    mul = mul === 7 ? 2 : mul + 1;
  }
  const r = 11 - (sum % 11);
  if (r === 11) return '0';
  if (r === 10) return 'K';
  return String(r);
}

export function isValidRut(input: string): boolean {
  const c = cleanRut(input);
  if (c.length < 2 || !/^\d+[0-9K]$/.test(c)) return false;
  const body = c.slice(0, -1);
  return computeDv(body) === c.slice(-1);
}

/** Formats as 12.345.678-5. Returns cleaned input unformatted if too short. */
export function formatRut(input: string): string {
  const c = cleanRut(input);
  if (c.length < 2) return c;
  const body = c.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${body}-${c.slice(-1)}`;
}
