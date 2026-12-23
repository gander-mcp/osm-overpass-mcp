import { AsyncLocalStorage } from "node:async_hooks";
import { isIPv6 } from "node:net";
import type { Config } from "./config.ts";

/** Address of the client whose HTTP request is being served. */
export const clientAddress = new AsyncLocalStorage<string | undefined>();

/** An IPv6 client owns its whole /64, so that is the unit to limit, not one address. */
function subnet(address: string): string {
  if (!isIPv6(address) || address.includes(".")) return address;
  const [head = "", tail = ""] = address.split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const gap = address.includes("::") ? 8 - front.length - back.length : 0;
  const groups = [...front, ...Array(gap).fill("0"), ...back];
  return `${groups
    .slice(0, 4)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/**
 * The client address: the connection's, or with `trustProxy` proxies in front the entry that
 * many places from the right of `X-Forwarded-For`. Each proxy appends the address it saw, so
 * that entry was added by the first trusted proxy; entries left of it come from the client
 * and can be forged. A shorter header falls back to the connection address.
 */
export function resolveClient(
  connection: string | undefined,
  forwardedFor: string | undefined,
  trustProxy: number,
): string | undefined {
  const entries = trustProxy > 0 ? (forwardedFor?.split(",") ?? []) : [];
  const forwarded = entries[entries.length - trustProxy]?.trim();
  const address = forwarded || connection;
  return address && subnet(address);
}

/** A call refused by a limit; the message is meant for the caller. */
export class LimitedError extends Error {}

/**
 * Limits for HTTP tool calls: slots across all clients (with a bounded wait queue)
 * and a minimum interval per client address. State lives in this process only.
 */
export class Limiter {
  #active = 0;
  #queue: Array<() => void> = [];
  #last = new Map<string, number>();
  #limits: Config["limits"];

  constructor(limits: Config["limits"]) {
    this.#limits = limits;
  }

  /** Resolves with a release function; throws {@link LimitedError} when refused. */
  async acquire(
    client: string | undefined,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<() => void> {
    const { ipIntervalMs } = this.#limits;
    const counted = ipIntervalMs > 0 && client !== undefined;
    // Monotonic: a wall clock set back would break the time order of the entries.
    const now = performance.now();
    if (counted) {
      // Expired entries go first, so the map holds only clients seen within the interval.
      // Entries are in insertion order, which is time order: stop at the first live one.
      for (const [address, at] of this.#last) {
        if (now - at < ipIntervalMs) break;
        this.#last.delete(address);
      }
      const at = this.#last.get(client);
      if (at !== undefined) {
        const seconds = Math.ceil((at + ipIntervalMs - now) / 1000);
        throw new LimitedError(
          `Too many requests from your address; retry in ${seconds} s.`,
        );
      }
      this.#last.set(client, now);
    }
    try {
      return await this.#slot(timeoutMs, signal);
    } catch (err) {
      // A refused call was not accepted, so it must not hold back the next one.
      // A newer call of this address may own the entry by now; leave that one.
      if (counted && this.#last.get(client) === now) this.#last.delete(client);
      throw err;
    }
  }

  #slot(timeoutMs: number, signal?: AbortSignal): Promise<() => void> {
    const { maxConcurrent, maxQueue } = this.#limits;
    if (maxConcurrent === 0) return Promise.resolve(() => {});
    if (this.#active < maxConcurrent) {
      this.#active++;
      return Promise.resolve(this.#releaser());
    }
    if (this.#queue.length >= maxQueue) {
      return Promise.reject(
        new LimitedError("The server is busy; retry in a few seconds."),
      );
    }
    return new Promise((resolve, reject) => {
      const stop = (err: LimitedError) => {
        cleanup();
        this.#queue.splice(this.#queue.indexOf(turn), 1);
        reject(err);
      };
      const onAbort = () =>
        stop(new LimitedError("The caller cancelled the request."));
      const timer = setTimeout(
        () =>
          stop(
            new LimitedError(
              "Timed out waiting for a free slot; the server is busy.",
            ),
          ),
        timeoutMs,
      );
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      // The releasing call hands its slot over, so `#active` stays as it is.
      const turn = () => {
        cleanup();
        resolve(this.#releaser());
      };
      this.#queue.push(turn);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  #releaser(): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = this.#queue.shift();
      if (next) next();
      else this.#active--;
    };
  }
}
