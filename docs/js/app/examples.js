// Console example texts (QA L-m1). All examples are preloaded; picking one
// before the preload finishes is queued, and Run waits for the last pick, so
// Run never executes the previously shown text.

export class ExampleLibrary {
  constructor(fetchText) {
    this.fetchText = fetchText;
    this.texts = new Map();
    this.ready = Promise.resolve();
    this.last = Promise.resolve();
    this.seq = 0;
  }

  preload(files) {
    this.ready = Promise.all(files.map((f) => this.fetchText(f).then((t) => { this.texts.set(f, t); })))
      .then(() => {}, () => {}); // a failed file is fetched again when picked
    return this.ready;
  }

  // Show example `file` through apply(text). Only the latest pick is applied.
  choose(file, apply) {
    const mine = ++this.seq;
    if (this.texts.has(file)) {
      apply(this.texts.get(file));
      this.last = Promise.resolve();
      return this.last;
    }
    this.last = this.ready
      .then(() => this.texts.get(file) ?? this.fetchText(file))
      .then((t) => {
        this.texts.set(file, t);
        if (mine === this.seq) apply(t);
      });
    return this.last;
  }

  // Await before reading the editor for Run.
  settled() {
    return this.last.catch(() => {});
  }
}

// "// params: {...}" comment at the end of an example file -> params object text
export function exampleParams(text) {
  const m = text.match(/^\/\/ params: (\{.*\})\s*$/m);
  return m ? m[1] : '{}';
}
