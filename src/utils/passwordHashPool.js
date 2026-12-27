/**
 * Hash many passwords with bcrypt on worker threads (bulk student import).
 * bcryptjs is pure JavaScript, so hashing a few hundred passwords on the main thread both takes seconds and blocks
 * every other request; spreading the work over a few short-lived workers uses the other CPU cores instead.
 */
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');

const WORKER_FILE = path.join(__dirname, 'passwordHashWorker.js');
const PER_WORKER_MIN = 4;

const cores = () => (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length) || 1;

const hashOnMainThread = (passwords, rounds) => Promise.all(passwords.map((p) => bcrypt.hash(p, rounds)));

const runWorker = (passwords, rounds) => new Promise((resolve, reject) => {
    const { Worker } = require('worker_threads');
    const w = new Worker(WORKER_FILE, { workerData: { passwords, rounds } });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', (code) => { if (code !== 0) reject(new Error(`password hash worker exited with ${code}`)); });
});

/** Returns the bcrypt hashes in the same order as `passwords`. Falls back to the main thread if workers fail. */
const hashPasswords = async (passwords, rounds = 10) => {
    if (!passwords.length) return [];
    const workers = Math.min(Math.max(1, cores() - 1), 6, Math.ceil(passwords.length / PER_WORKER_MIN));
    if (workers <= 1) return hashOnMainThread(passwords, rounds);
    const size = Math.ceil(passwords.length / workers);
    const chunks = Array.from({ length: workers }, (_, i) => passwords.slice(i * size, (i + 1) * size)).filter((c) => c.length);
    try {
        return (await Promise.all(chunks.map((c) => runWorker(c, rounds)))).flat();
    } catch (e) {
        console.error('[passwordHashPool] workers failed, hashing on the main thread:', e.message);
        return hashOnMainThread(passwords, rounds);
    }
};

module.exports = { hashPasswords };
