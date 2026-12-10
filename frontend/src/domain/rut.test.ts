import { cleanRut, formatRut, isValidRut } from './rut';

describe('rut', () => {
  it('validates correct RUTs', () => {
    expect(isValidRut('12.345.678-5')).toBe(true);
    expect(isValidRut('76.086.428-5')).toBe(true);
    expect(isValidRut('10000013-K')).toBe(true);
  });
  it('rejects invalid RUTs', () => {
    expect(isValidRut('12.345.678-9')).toBe(false);
    expect(isValidRut('')).toBe(false);
    expect(isValidRut('abc')).toBe(false);
  });
  it('formats', () => {
    expect(formatRut('123456785')).toBe('12.345.678-5');
    expect(formatRut('10000013k')).toBe('10.000.013-K');
  });
  it('cleans', () => {
    expect(cleanRut('12.345.678-5')).toBe('123456785');
  });
});
