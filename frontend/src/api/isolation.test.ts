import { expect, it, vi, afterEach } from 'vitest';
import { apiRequest, setTenant } from './client';
afterEach(() => {
  vi.unstubAllGlobals();
  setTenant(null);
});
it('never retries a write under a different OTEC', async () => {
  setTenant('A');
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('{}', { status: 401 }))
    .mockImplementationOnce(async () => {
      setTenant('B');
      return new Response('{}');
    })
    .mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', fetch);
  await expect(apiRequest('/courses', { method: 'POST' })).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
});
