// Lookahead brickwall limiter. Fixed 5 ms latency whether enabled or not,
// so toggling it never shifts timing. Export compensates for the latency
// (see LIMITER_LOOKAHEAD_SEC in src/audio/graph.ts).
class KitLimiter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "ceiling", defaultValue: -1, minValue: -24, maxValue: 0, automationRate: "k-rate" },
      { name: "release", defaultValue: 80, minValue: 1, maxValue: 2000, automationRate: "k-rate" },
      { name: "enabled", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: "k-rate" },
    ];
  }

  constructor() {
    super();
    this.la = Math.round(sampleRate * 0.005);
    this.size = this.la + 1;
    this.buf = [new Float32Array(this.size), new Float32Array(this.size)];
    this.pos = 0;
    this.n = 0; // absolute sample index
    // Monotonic deque for the sliding minimum of required gain
    this.cap = this.size + 2;
    this.dqV = new Float32Array(this.cap);
    this.dqI = new Float64Array(this.cap);
    this.head = 0;
    this.count = 0;
    this.g = 1;
    this.attackCoef = 1 - Math.exp(-1 / Math.max(1, this.la / 4));
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const out = outputs[0];
    const frames = out[0].length;
    const ceil = Math.pow(10, parameters.ceiling[0] / 20);
    const enabled = parameters.enabled[0] >= 0.5;
    const relCoef = 1 - Math.exp(-1 / ((parameters.release[0] / 1000) * sampleRate));
    const inL = input[0];
    const inR = input[1] || input[0];
    const [bL, bR] = this.buf;

    for (let i = 0; i < frames; i++) {
      const xl = inL ? inL[i] : 0;
      const xr = inR ? inR[i] : 0;
      bL[this.pos] = xl;
      bR[this.pos] = xr;
      const rd = (this.pos + 1) % this.size;
      const dl = bL[rd];
      const dr = bR[rd];
      this.pos = rd;

      if (!enabled) {
        out[0][i] = dl;
        if (out[1]) out[1][i] = dr;
        this.g = 1;
        this.count = 0;
        this.n++;
        continue;
      }

      const peak = Math.max(Math.abs(xl), Math.abs(xr));
      const req = peak > ceil ? ceil / peak : 1;

      // push into deque
      while (this.count > 0) {
        const back = (this.head + this.count - 1) % this.cap;
        if (this.dqV[back] >= req) this.count--;
        else break;
      }
      const slot = (this.head + this.count) % this.cap;
      this.dqV[slot] = req;
      this.dqI[slot] = this.n;
      this.count++;
      while (this.count > 0 && this.dqI[this.head] < this.n - this.la) {
        this.head = (this.head + 1) % this.cap;
        this.count--;
      }
      const target = this.dqV[this.head];

      this.g += (target - this.g) * (target < this.g ? this.attackCoef : relCoef);
      let yl = dl * this.g;
      let yr = dr * this.g;
      // Safety clamp for whatever the smoothing let through
      if (yl > ceil) yl = ceil; else if (yl < -ceil) yl = -ceil;
      if (yr > ceil) yr = ceil; else if (yr < -ceil) yr = -ceil;
      out[0][i] = yl;
      if (out[1]) out[1][i] = yr;
      this.n++;
    }
    return true;
  }
}

registerProcessor("kit-limiter", KitLimiter);
