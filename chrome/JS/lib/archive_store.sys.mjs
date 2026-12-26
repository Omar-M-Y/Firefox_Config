// Shared storage for dia-archive.json across all browser windows.
// Serialises reads and writes in one queue so two windows archiving at once
// can't overwrite each other or collide on the temporary file.

const KEEP_DAYS = 30;
const KEEP_MAX = 200;
const FILE = PathUtils.join(PathUtils.profileDir, "dia-archive.json");

let queue = Promise.resolve();
let writeSeq = 0;

function enqueue(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function readUnlocked() {
  try {
    const list = await IOUtils.readJSON(FILE);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

async function writeUnlocked(list) {
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  list = list
    .filter(e => e.archivedAt > cutoff)
    .sort((a, b) => b.archivedAt - a.archivedAt)
    .slice(0, KEEP_MAX);
  const tmpPath = `${FILE}.${Services.appinfo.processID}.${Date.now()}.${++writeSeq}.tmp`;
  await IOUtils.writeJSON(FILE, list, { tmpPath });
  return list;
}

export function readArchive() {
  return enqueue(readUnlocked);
}

export function writeArchive(list) {
  return enqueue(() => writeUnlocked(list));
}

export function changeArchive(change) {
  return enqueue(async () => writeUnlocked(change(await readUnlocked())));
}
