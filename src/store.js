/**
 * Bounded in-memory task journal. OpenBot remains the source of truth for
 * delivery state; this store keeps the web console's recent history across
 * page reloads while the server is running.
 */
export class TaskStore {
  constructor({ maxTasks = 100 } = {}) {
    this.maxTasks = maxTasks;
    /** @type {Map<string, any>} */
    this.tasks = new Map();
  }

  add(task) {
    this.tasks.set(task.id, { ...task });
    while (this.tasks.size > this.maxTasks) {
      const oldestKey = this.tasks.keys().next().value;
      this.tasks.delete(oldestKey);
    }
    return this.get(task.id);
  }

  get(id) {
    const task = this.tasks.get(id);
    return task ? { ...task } : undefined;
  }

  update(id, patch) {
    const current = this.tasks.get(id);
    if (!current) return undefined;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    this.tasks.set(id, next);
    return { ...next };
  }

  /** Return most recent tasks first. */
  list() {
    return [...this.tasks.values()].reverse().map((task) => ({ ...task }));
  }

  clear() {
    this.tasks.clear();
  }
}
