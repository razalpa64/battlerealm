// Generic object pool. Bounds allocations for particles, debris, AI queries, FX echoes.
export class Pool {
  constructor(factory, reset, initial = 0) {
    this.factory = factory;
    this.reset = reset;
    this.free = [];
    this.active = [];
    for (let i = 0; i < initial; i++) this.free.push(factory());
  }
  acquire(...args) {
    const obj = this.free.pop() || this.factory();
    obj._dead = false;
    this.reset(obj, ...args);
    this.active.push(obj);
    return obj;
  }
  release(obj) {
    obj._dead = true;
    const i = this.active.indexOf(obj);
    if (i >= 0) this.active.splice(i, 1);
    if (this.free.length < 512) this.free.push(obj); // bound cache
  }
  // Sweep active list; releases anything flagged dead. Returns released count.
  sweep() {
    let released = 0;
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (this.active[i]._dead) {
        const obj = this.active[i];
        this.active.splice(i, 1);
        if (this.free.length < 512) this.free.push(obj);
        released++;
      }
    }
    return released;
  }
  get activeCount() { return this.active.length; }
}
