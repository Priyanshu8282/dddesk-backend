// Worker thread for utils/passwordHashPool.js
const { parentPort, workerData } = require('worker_threads');
const bcrypt = require('bcryptjs');

const { passwords, rounds } = workerData;
parentPort.postMessage(passwords.map((p) => bcrypt.hashSync(p, rounds)));
