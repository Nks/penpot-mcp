/**
 * file-lock.ts
 *
 * One write to a file at a time, within this server process.
 *
 * Every write tool reads the file, builds its change from what it read, and sends it. Two calls
 * for the same file started together both read the same revision; the second then lands on top
 * of the first without having seen it, and Penpot reports the first as a change-set from another
 * session — a "stale write" raised against the server's own other call. Queuing the calls per
 * file lets each read what the one before it wrote.
 */

const tails = new Map<string, Promise<unknown>>()

/** Runs `fn` once every earlier call for the same `fileId` has settled, and resolves to its result. */
export function withFileLock<T>(fileId: string, fn: () => Promise<T>): Promise<T> {
  const run = (tails.get(fileId) ?? Promise.resolve()).then(fn)
  // The queue carries on whether this call fails or not.
  const tail = run.catch(() => undefined)
  tails.set(fileId, tail)
  void tail.then(() => {
    if (tails.get(fileId) === tail) tails.delete(fileId)
  })
  return run
}
