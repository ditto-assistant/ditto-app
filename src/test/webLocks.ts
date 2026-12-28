/** jsdom has no Web Locks. One queue per name is enough within a test. */
const queues = new Map<string, Promise<unknown>>()

if (!navigator.locks)
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request<T>(name: string, work: () => Promise<T>) {
        const next = (queues.get(name) ?? Promise.resolve()).then(work, work)
        queues.set(name, next)
        const settled = () => {
          if (queues.get(name) === next) queues.delete(name)
        }
        next.then(settled, settled)
        return next
      },
    },
  })
