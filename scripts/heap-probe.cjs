// Sonda de memória do app (#500), só para scripts/heap-check.sh, nunca no servidor. Carregada com
// `node --require /sonda/heap-probe.cjs --expose-gc server.js`: conta requisições em voo e, quando o app fica ocioso por 2 s,
// força o GC e escreve no stderr uma linha JSON com o heap que sobrou de verdade.
const http = require("node:http");
let inflight = 0;
let started = 0;
let finished = 0;
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, req, res) {
  if (event === "request" && res) {
    inflight++;
    started++;
    let done = false;
    const end = () => {
      if (!done) {
        done = true;
        inflight--;
        finished++;
      }
    };
    res.once("finish", end);
    res.once("close", end);
  }
  return emit.apply(this, arguments);
};
setInterval(() => {
  const m = process.memoryUsage();
  process.stderr.write(
    JSON.stringify({ t: Date.now(), inflight, started, finished, heapMB: Math.round(m.heapUsed / 1048576), extMB: Math.round(m.external / 1048576), abMB: Math.round(m.arrayBuffers / 1048576), rssMB: Math.round(m.rss / 1048576) }) + "\n",
  );
}, 500).unref();
let idleSince = 0;
let lastGcAt = -1;
setInterval(() => {
  if (inflight > 0) { idleSince = 0; return; }
  if (!idleSince) idleSince = Date.now();
  if (Date.now() - idleSince > 2000 && lastGcAt !== finished && global.gc) {
    global.gc(); global.gc();
    lastGcAt = finished;
    process.stderr.write(JSON.stringify({ gc: true, finished, heapMB: Math.round(process.memoryUsage().heapUsed / 1048576) }) + "\n");
  }
}, 500).unref();
