// Actions started together settle together. A suspended render can keep an
// otherwise finished action open until the new UI (including form defaults)
// has committed.
type Job = () => void
let serial = 0
export class ActionGroup {
  readonly id = ++serial
  readonly navigation = typeof window !== 'undefined' && window.event?.type === 'popstate'
  transition = false
  private count = 0
  private jobs: Job[] = []
  finished = false
  after(job: Job) {
    if (this.finished) job()
    else this.jobs.push(job)
  }
  hold() {
    this.count++
    let released = false
    return () => {
      if (released) return
      released = true
      if (--this.count !== 0) return
      this.finished = true
      for (const job of this.jobs.splice(0)) job()
    }
  }
}

export let activeAction: ActionGroup | undefined
// An async action can start another transition after awaiting data. Only
// join the work that touches the same root. Independent forms in different
// roots must be able to finish in either order.
export function assignAction(root: { action?: ActionGroup }, action = activeAction) {
  const prior = root.action
  if (action === prior) return
  if (action && prior && !prior.finished) {
    // Older queued actions can resume after the next dispatch. Avoid
    // introducing a cycle when one of them schedules another update.
    if (action.id < prior.id) return
    action.after(prior.hold())
  }
  root.action = action
}
export let latestAction: ActionGroup | undefined
export let actionSequence = 0

export function withAction<T>(group: ActionGroup | undefined, fn: () => T) {
  const parent = activeAction
  activeAction = group
  try {
    return fn()
  } finally {
    activeAction = parent
  }
}
export function runAction<T>(fn: () => T, done?: Job): T {
  const action = activeAction ?? new ActionGroup()
  latestAction = action
  actionSequence++
  const finish = action.hold()
  if (done) action.after(done)
  let async = false
  try {
    const result = withAction(action, fn)
    if (typeof (result as any)?.then === 'function') {
      async = true
      Promise.resolve(result).then(finish, finish)
    }
    return result
  } finally {
    if (!async) queueMicrotask(finish)
  }
}
