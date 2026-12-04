// Timers for the one reseat animation (UI-DESIGN §8).
// cancel() stops every pending step AND settles every pending wait(), so code
// that awaits the animation always continues (QA R2-M1: a cancelled wait used
// to hang forever and left "Propose reseats" dead).

export class SweepClock {
  constructor({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.timers = new Set();
    this.waits = new Set();
    this.gen = 0;
  }

  // Run fn after ms unless cancelled first.
  later(fn, ms) {
    const gen = this.gen;
    const t = this.setTimer(() => {
      this.timers.delete(t);
      if (gen === this.gen) fn();
    }, ms);
    this.timers.add(t);
  }

  // Resolves true after ms, or false as soon as cancel() is called.
  wait(ms) {
    return new Promise((resolve) => {
      const done = (v) => { this.waits.delete(done); resolve(v); };
      this.waits.add(done);
      this.later(() => done(true), ms);
    });
  }

  cancel() {
    this.gen++;
    for (const t of this.timers) this.clearTimer(t);
    this.timers.clear();
    for (const done of [...this.waits]) done(false);
  }

  get active() {
    return this.timers.size > 0 || this.waits.size > 0;
  }
}
