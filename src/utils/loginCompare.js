'use strict';

// Keep bcrypt's CPU work off the HTTP event loop. Jobs stay in this process,
// have no shared credentials and never log inputs or comparison results.
const { Worker, parentPort, workerData } = require('node:worker_threads');
const { availableParallelism } = require('node:os');
const { HttpError } = require('./httpError');

if (workerData?.itacmLoginWorker) {
  const bcrypt = require('bcryptjs');
  parentPort.on('message', ({ password, hash }) => {
    try {
      parentPort.postMessage({ match: bcrypt.compareSync(password, hash) });
    } catch {
      parentPort.postMessage({ failed: true });
    }
  });
}

// Reserve CPU time for the request loop and PostgreSQL. Containers can
// lower the cap when the CPU quota is smaller than the affinity mask.
const budget = Math.max(1, availableParallelism() - 1);
const configured = Number(process.env.LOGIN_WORKERS);
const limit = Math.min(budget, Number.isInteger(configured) && configured > 0 ? Math.min(16, configured) : 10);
const timing = require('node:diagnostics_channel').channel('itacm.login.compare');
const pending = [];
const workers = new Set();

function startWorker() {
  const worker = new Worker(__filename, { workerData: { itacmLoginWorker: true } });
  const slot = { worker, job: null };
  workers.add(slot);
  worker.on('message', result => {
    const job = slot.job;
    if (!job) return;
    slot.job = null;
    if (timing.hasSubscribers) timing.publish({
      wait: job.started - job.queued, work: performance.now() - job.started, limit,
    });
    if (result.failed) job.reject(new Error('Login verification failed'));
    else job.resolve(result.match);
    worker.unref();
    // Return burst memory to the OS after a quiet minute.
    slot.idle = setTimeout(() => {
      if (!slot.job && workers.size > 1 && workers.delete(slot)) worker.terminate();
    }, 60000).unref();
    pump();
  });
  function remove() {
    clearTimeout(slot.idle);
    if (!workers.delete(slot)) return;
    slot.job?.reject(new HttpError(503, 'Login temporarily unavailable'));
    slot.job = null;
    pump();
  }
  worker.once('error', remove);
  worker.once('exit', remove);
  return slot;
}

function pump() {
  while (pending.length) {
    let slot = [...workers].find(w => !w.job);
    if (!slot && workers.size >= limit) return;
    const job = pending.shift();
    try {
      slot ??= startWorker();
      clearTimeout(slot.idle);
      job.started = performance.now();
      slot.job = job;
      slot.worker.ref();
      slot.worker.postMessage({ password: job.password, hash: job.hash });
    } catch {
      if (slot) {
        slot.job = null;
        slot.worker.unref();
      }
      job.reject(new HttpError(503, 'Login temporarily unavailable'));
    }
  }
}

module.exports = function compare(password, hash) {
  if (typeof password !== 'string' || typeof hash !== 'string') return Promise.resolve(false);
  if (pending.length >= 1024) throw new HttpError(503, 'Login queue full');
  return new Promise((resolve, reject) => {
    pending.push({ queued: performance.now(), password, hash, resolve, reject });
    pump();
  });
};
