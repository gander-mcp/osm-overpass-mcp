import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { expect } from "expect";
import { LimitedError, Limiter, resolveClient } from "../src/limits.ts";

const limits = (over: Partial<ConstructorParameters<typeof Limiter>[0]>) => ({
  maxConcurrent: 0,
  maxQueue: 0,
  ipIntervalMs: 0,
  trustProxy: false,
  ...over,
});

describe("Limiter slots", () => {
  it("lets everything through when off", async () => {
    const l = new Limiter(limits({}));
    await Promise.all([1, 2, 3].map(() => l.acquire("a", 1000)));
  });

  it("queues in arrival order and hands a slot over on release", async () => {
    const l = new Limiter(limits({ maxConcurrent: 1, maxQueue: 2 }));
    const order: number[] = [];
    const first = await l.acquire("a", 1000);
    const second = l.acquire("b", 1000).then((r) => {
      order.push(2);
      return r;
    });
    const third = l.acquire("c", 1000).then((r) => {
      order.push(3);
      return r;
    });
    await sleep(5);
    expect(order).toEqual([]);
    first();
    (await second)();
    (await third)();
    expect(order).toEqual([2, 3]);
  });

  it("refuses when the queue is full", async () => {
    const l = new Limiter(limits({ maxConcurrent: 1 }));
    await l.acquire("a", 1000);
    await expect(l.acquire("b", 1000)).rejects.toThrow(LimitedError);
  });

  it("gives up waiting when the budget ends", async () => {
    const l = new Limiter(limits({ maxConcurrent: 1, maxQueue: 1 }));
    await l.acquire("a", 1000);
    await expect(l.acquire("b", 20)).rejects.toThrow(/timed out/i);
  });

  it("leaves the queue when the caller cancels", async () => {
    const l = new Limiter(limits({ maxConcurrent: 1, maxQueue: 1 }));
    const first = await l.acquire("a", 1000);
    const ctl = new AbortController();
    const waiting = l.acquire("b", 1000, ctl.signal);
    ctl.abort();
    await expect(waiting).rejects.toThrow(/cancelled/i);
    // The queue place is free again and the slot still works.
    const next = l.acquire("c", 1000);
    first();
    (await next)();
  });

  it("frees the slot once, even when released twice", async () => {
    const l = new Limiter(limits({ maxConcurrent: 1 }));
    const release = await l.acquire("a", 1000);
    release();
    release();
    await l.acquire("b", 1000);
    await expect(l.acquire("c", 1000)).rejects.toThrow(LimitedError);
  });
});

describe("Limiter interval", () => {
  it("rejects a second call of one address and tells the wait", async () => {
    const l = new Limiter(limits({ ipIntervalMs: 2000 }));
    await l.acquire("a", 1000);
    await expect(l.acquire("a", 1000)).rejects.toThrow(/retry in [12] s/);
  });

  it("does not share the interval between addresses", async () => {
    const l = new Limiter(limits({ ipIntervalMs: 2000 }));
    await l.acquire("a", 1000);
    await l.acquire("b", 1000);
  });

  it("accepts again after the interval, rejected calls not moving it", async () => {
    const l = new Limiter(limits({ ipIntervalMs: 300 }));
    await l.acquire("a", 1000);
    await sleep(100);
    await expect(l.acquire("a", 1000)).rejects.toThrow(LimitedError);
    await sleep(250);
    await l.acquire("a", 1000);
  });

  it("does not count a call refused by the slot limit", async () => {
    const l = new Limiter(limits({ maxConcurrent: 1, ipIntervalMs: 60_000 }));
    const release = await l.acquire("a", 1000);
    await expect(l.acquire("b", 1000)).rejects.toThrow(/busy/i);
    // `b` was not accepted, so it may try again at once, now with a free slot.
    release();
    await l.acquire("b", 1000);
  });

  it("ignores a call with no known address", async () => {
    const l = new Limiter(limits({ ipIntervalMs: 2000 }));
    await l.acquire(undefined, 1000);
    await l.acquire(undefined, 1000);
  });
});

describe("resolveClient", () => {
  it("uses the connection address by default and ignores the header", () => {
    expect(resolveClient("10.0.0.2", "203.0.113.9", false)).toBe("10.0.0.2");
  });

  it("uses the last forwarded entry when the proxy is trusted", () => {
    expect(resolveClient("10.0.0.1", "203.0.113.9, 10.0.0.2", true)).toBe(
      "10.0.0.2",
    );
  });

  it("is not moved by a forged leading entry", () => {
    expect(resolveClient("10.0.0.1", "1.1.1.1, 198.51.100.4", true)).toBe(
      "198.51.100.4",
    );
  });

  it("falls back to the connection address without a usable header", () => {
    expect(resolveClient("10.0.0.1", undefined, true)).toBe("10.0.0.1");
    expect(resolveClient("10.0.0.1", " ", true)).toBe("10.0.0.1");
  });

  it("groups IPv6 addresses of one /64 and keeps IPv4 as is", () => {
    const a = resolveClient("2001:db8:1:2::1", undefined, false);
    expect(resolveClient("2001:DB8:1:2:ffff::9", undefined, false)).toBe(a);
    expect(a).toBe("2001:db8:1:2::/64");
    expect(resolveClient("2001:db8:1:3::1", undefined, false)).not.toBe(a);
    expect(resolveClient("::1", undefined, false)).toBe("0:0:0:0::/64");
    expect(resolveClient("::ffff:1.2.3.4", undefined, false)).toBe(
      "::ffff:1.2.3.4",
    );
    expect(resolveClient("1.2.3.4", undefined, false)).toBe("1.2.3.4");
  });
});
