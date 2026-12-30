// tinyasr (github.com/dkaraush/tinyasr, Apache-2.0) in WebAssembly. Adapted from its web demo: one thread, no language detection.
let x, MEM, vad, para, S = 0;
const models = {};
const mem = () => new Uint8Array(MEM.buffer);
const str = p => { if (!p) return ""; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); };
const put = b => { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; };
const free = ([p, n]) => x.tinyasr_dealloc(p, n);
const withPcm = (a, f) => {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
};
function load(file, buf) {
  if (models[file]) return;
  const a = put(new Uint8Array(buf)), v = put(vad), err = x.tinyasr_alloc(256);
  mem()[err] = 0;
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256), e = str(err);
  free(a); free(v); x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || "could not load the model");
  if (para) { const pb = put(para), pe = x.tinyasr_alloc(256); x.tinyasr_set_para(m, pb[0], pb[1], pe, 256); free(pb); x.tinyasr_dealloc(pe, 256); }
  models[file] = m;
}
function create(make, lang) {
  const l = put(new TextEncoder().encode(lang + "\0")), err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = make(l[0], err, 512), e = str(err);
  free(l); x.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || "could not start recognition");
  return p;
}
onmessage = ({ data: m }) => {
  try {
    if (m.type === "init") {
      vad = new Uint8Array(m.vad); para = m.para && new Uint8Array(m.para);
      x = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now: () => performance.now() / 1000 } }).exports;
      MEM = x.memory;
    } else if (m.type === "model") {
      load(m.file, m.buf); postMessage({ type: "loaded", file: m.file });
    } else if (m.type === "start") {
      if (S) { x.tinyasr_session_free(S); S = 0; }
      S = create((l, e, n) => x.tinyasr_session_new(models[m.file], l, x.tinyasr_clock(), 1, 0, e, n), m.lang);
    } else if (m.type === "audio") {
      if (S) postMessage({ type: "events", ev: JSON.parse(str(withPcm(m.x, p => x.tinyasr_session_push(S, p, m.x.length)))) });
    } else if (m.type === "stop") {
      if (S) { postMessage({ type: "events", ev: JSON.parse(str(x.tinyasr_session_finish(S))) }); x.tinyasr_session_free(S); S = 0; }
      postMessage({ type: "done" });
    } else if (m.type === "file") {
      const f = create((l, e, n) => x.tinyasr_file_new(models[m.file], l, 4, e, n), m.lang);
      const drain = () => { for (let r; (r = x.tinyasr_file_next(f));) postMessage({ type: "events", ev: [{ type: "commit", words: JSON.parse(str(r)) }] }); };
      for (let o = 0; o < m.x.length; o += 80000) {
        const c = m.x.subarray(o, o + 80000);
        withPcm(c, p => x.tinyasr_file_push(f, p, c.length)); drain();
        postMessage({ type: "progress", p: Math.min(1, (o + 80000) / m.x.length) });
      }
      x.tinyasr_file_finish(f); drain(); x.tinyasr_file_free(f);
      postMessage({ type: "done" });
    }
  } catch (err) { postMessage({ type: "error", text: String(err && err.message || err) }); }
};
