import { describe, it, expect, beforeEach } from 'vitest';
import { cache, memStore, withCache } from '../../server/services/cache';

describe('cache fallback', () => {
  beforeEach(async () => {
    if (memStore) memStore.clear();
    await cache.flush();
  });

  it('in-memory memStore behaves like map', () => {
    if (!memStore) throw new Error('memStore not available');
    memStore.set('k1', JSON.stringify('v1'));
    expect(JSON.parse(memStore.get('k1')!)).toBe('v1');
    memStore.delete('k1');
    expect(memStore.get('k1')).toBeUndefined();
  });

  it('set and get store and retrieve objects', async () => {
    const obj = { a: 1, b: 'x' };
    const ok = await cache.set('objKey', obj);
    expect(ok).toBe(true);
    const got = await cache.get<typeof obj>('objKey');
    expect(got).toEqual(obj);
  });

  it('del removes a key', async () => {
    await cache.set('delKey', { v: 2 });
    const before = await cache.get('delKey');
    expect(before).toBeTruthy();
    const ok = await cache.del('delKey');
    expect(ok).toBe(true);
    const after = await cache.get('delKey');
    expect(after).toBeNull();
  });

  it('flush clears all keys', async () => {
    await cache.set('kA', 1);
    await cache.set('kB', 2);
    expect(await cache.get('kA')).toBe(1);
    expect(await cache.get('kB')).toBe(2);
    const ok = await cache.flush();
    expect(ok).toBe(true);
    expect(await cache.get('kA')).toBeNull();
    expect(await cache.get('kB')).toBeNull();
  });

  it('set with expiration returns true and get returns value immediately', async () => {
    const ok = await cache.set('expKey', { now: true }, 1);
    expect(ok).toBe(true);
    const got = await cache.get('expKey');
    expect(got).toEqual({ now: true });
  });

  it('get returns null for missing keys', async () => {
    const got = await cache.get('no-such-key');
    expect(got).toBeNull();
  });

  it('concurrent set/get for multiple keys is consistent', async () => {
    const keys = Array.from({ length: 5 }, (_, i) => `ckey-${i}`);
    await Promise.all(keys.map((k, i) => cache.set(k, { i })));
    const results = await Promise.all(keys.map((k) => cache.get(k)));
    expect(results.every((r, idx) => (r as any).i === idx)).toBe(true);
  });

  it('withCache decorator caches results across calls', async () => {
    let calls = 0;

    class T {
      @withCache('test-deco', 60)
      async multiply(x: number) {
        calls++;
        return x * 2;
      }
    }

    const t = new T();
    const a = await (t as any).multiply(3);
    const b = await (t as any).multiply(3);
    expect(a).toBe(6);
    expect(b).toBe(6);
    expect(calls).toBe(1);
  });
});
