import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const archiver = require('archiver');
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import getDb from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXPORT_DIR = path.join(__dirname, 'exports');
const EXPIRE_HOURS = 24;
const MAX_CONCURRENT = 2;

if (!fs.existsSync(EXPORT_DIR)) {
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
}

const taskState = new Map();
const sseClients = new Map();

function sanitizeFilename(str) {
  return str.replace(/[^a-z0-9_\-\u4e00-\u9fa5]/gi, '_').substring(0, 80);
}

function broadcastProgress(taskId, data) {
  const clients = sseClients.get(taskId);
  if (!clients) return;
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    if (!res.writableEnded) {
      res.write(msg);
    }
  }
}

function addSseClient(taskId, res) {
  if (!sseClients.has(taskId)) {
    sseClients.set(taskId, new Set());
  }
  sseClients.get(taskId).add(res);
  res.on('close', () => {
    const clients = sseClients.get(taskId);
    if (clients) {
      clients.delete(res);
      if (clients.size === 0) {
        sseClients.delete(taskId);
      }
    }
  });
}

async function updateTask(taskId, updates) {
  const db = await getDb();
  const fields = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  const values = Object.values(updates);
  values.push(taskId);
  db.prepare(`UPDATE export_tasks SET ${fields} WHERE id = ?`).run(...values);

  const task = db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(taskId);
  broadcastProgress(taskId, { type: 'update', task });
  return task;
}

async function getTask(taskId) {
  const db = await getDb();
  return db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(taskId);
}

async function findScreenshots(urlId, startDate, endDate) {
  const db = await getDb();
  let sql = 'SELECT * FROM screenshots WHERE url_id = ?';
  const params = [urlId];

  if (startDate) {
    sql += ' AND DATE(created_at) >= ?';
    params.push(startDate);
  }
  if (endDate) {
    sql += ' AND DATE(created_at) <= ?';
    params.push(endDate);
  }
  sql += ' ORDER BY created_at ASC';

  return db.prepare(sql).all(...params);
}

function streamFileToZip(archive, filePath, zipEntryName) {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    archive.append(stream, { name: zipEntryName });
    stream.on('end', resolve);
  });
}

async function processTask(taskId) {
  const state = taskState.get(taskId);
  if (!state) return;

  try {
    const initialTask = await updateTask(taskId, {
      status: 'running',
      started_at: new Date().toISOString()
    });
    broadcastProgress(taskId, { type: 'start', task: initialTask });

    const urlIds = JSON.parse(initialTask.url_ids);
    const db = await getDb();
    const mode = initialTask.mode;

    const allScreenshots = [];
    const urlInfoMap = new Map();

    for (const urlId of urlIds) {
      const urlRec = db.prepare('SELECT * FROM urls WHERE id = ?').get(urlId);
      if (!urlRec) continue;
      urlInfoMap.set(urlId, urlRec);
      const shots = await findScreenshots(urlId, initialTask.start_date, initialTask.end_date);
      for (const s of shots) {
        allScreenshots.push({ ...s, _url: urlRec });
      }
    }

    const totalFiles = allScreenshots.length;
    await updateTask(taskId, { total_files: totalFiles, processed_files: 0, progress: 0 });

    if (totalFiles === 0) {
      await updateTask(taskId, {
        status: 'failed',
        error_message: '指定条件下没有找到截图',
        completed_at: new Date().toISOString()
      });
      broadcastProgress(taskId, { type: 'error', message: '没有找到截图' });
      taskState.delete(taskId);
      return;
    }

    const exportTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const taskExportDir = path.join(EXPORT_DIR, taskId);
    if (!fs.existsSync(taskExportDir)) {
      fs.mkdirSync(taskExportDir, { recursive: true });
    }

    const zipOutputs = [];
    const metadataList = [];

    if (mode === 'separate') {
      for (const urlId of urlIds) {
        const urlRec = urlInfoMap.get(urlId);
        if (!urlRec) continue;
        const urlShots = allScreenshots.filter(s => s.url_id === urlId);
        if (urlShots.length === 0) continue;

        const zipName = `${sanitizeFilename(urlRec.name)}_${exportTimestamp}.zip`;
        const zipPath = path.join(taskExportDir, zipName);
        const metadata = await buildZipForUrl(taskId, urlRec, urlShots, zipPath, state);
        zipOutputs.push({ zipPath, zipName, urlId });
        metadataList.push(metadata);
      }
    } else {
      const zipName = `screenshots_${exportTimestamp}.zip`;
      const zipPath = path.join(taskExportDir, zipName);
      const metadata = await buildMergedZip(taskId, allScreenshots, urlInfoMap, zipPath, state);
      zipOutputs.push({ zipPath, zipName, urlId: 'merged' });
      metadataList.push(metadata);
    }

    if (state.cancelled) {
      await cleanupTask(taskId);
      return;
    }

    const metadataJson = JSON.stringify({
      exported_at: new Date().toISOString(),
      mode,
      start_date: initialTask.start_date,
      end_date: initialTask.end_date,
      exports: metadataList
    }, null, 2);

    const metadataPath = path.join(taskExportDir, 'metadata.json');
    fs.writeFileSync(metadataPath, metadataJson, 'utf-8');

    let finalZipPath, finalZipName;
    if (zipOutputs.length === 1 && mode === 'merged') {
      finalZipPath = zipOutputs[0].zipPath;
      finalZipName = zipOutputs[0].zipName;
    } else {
      finalZipName = `export_${exportTimestamp}.zip`;
      finalZipPath = path.join(taskExportDir, finalZipName);
      await createBundleZip(taskExportDir, zipOutputs.map(z => z.zipPath), metadataPath, finalZipPath);
    }

    const expiredAt = new Date(Date.now() + EXPIRE_HOURS * 3600 * 1000).toISOString();
    const downloadUrl = `/api/exports/${taskId}/download`;

    await updateTask(taskId, {
      status: 'completed',
      completed_at: new Date().toISOString(),
      expired_at: expiredAt,
      download_path: finalZipPath,
      download_url: downloadUrl,
      progress: 100,
      file_count: totalFiles
    });

    const finalTask = await getTask(taskId);
    broadcastProgress(taskId, { type: 'complete', task: finalTask });

  } catch (err) {
    console.error(`Export task ${taskId} failed:`, err);
    try {
      await updateTask(taskId, {
        status: 'failed',
        error_message: err.message || String(err),
        completed_at: new Date().toISOString()
      });
    } catch (e) {}
    broadcastProgress(taskId, { type: 'error', message: err.message || String(err) });
  } finally {
    taskState.delete(taskId);
    processNext();
  }
}

async function buildZipForUrl(taskId, urlRec, screenshots, zipPath, state) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    const metadata = {
      url_id: urlRec.id,
      url: urlRec.url,
      name: urlRec.name,
      file_count: screenshots.length,
      screenshots: []
    };

    output.on('close', () => resolve(metadata));
    archive.on('error', reject);
    archive.pipe(output);

    let processed = 0;
    const addNext = async () => {
      if (state.cancelled) {
        archive.abort();
        return reject(new Error('Task cancelled'));
      }
      if (state.paused) {
        setTimeout(addNext, 200);
        return;
      }
      if (processed >= screenshots.length) {
        const metaJson = JSON.stringify({
          url_id: urlRec.id,
          url: urlRec.url,
          name: urlRec.name,
          exported_at: new Date().toISOString(),
          screenshots: metadata.screenshots
        }, null, 2);
        archive.append(metaJson, { name: 'metadata.json' });
        archive.finalize();
        return;
      }

      const shot = screenshots[processed];
      if (fs.existsSync(shot.file_path)) {
        const dateFolder = new Date(shot.created_at).toISOString().split('T')[0];
        const fileName = path.basename(shot.file_path);
        const entryName = `${dateFolder}/${fileName}`;

        await streamFileToZip(archive, shot.file_path, entryName);

        metadata.screenshots.push({
          id: shot.id,
          file_name: fileName,
          path: entryName,
          created_at: shot.created_at,
          width: shot.width,
          height: shot.height,
          size_bytes: fs.existsSync(shot.file_path) ? fs.statSync(shot.file_path).size : 0
        });
      }

      processed++;
      const task = await getTask(taskId);
      const prevProcessed = task.processed_files || 0;
      const newProcessed = prevProcessed + 1;
      const progress = task.total_files ? Math.round((newProcessed / task.total_files) * 100 * 10) / 10 : 0;
      await updateTask(taskId, {
        processed_files: newProcessed,
        current_file: path.basename(shot.file_path),
        progress
      });
      setImmediate(addNext);
    };
    setImmediate(addNext);
  });
}

async function buildMergedZip(taskId, screenshots, urlInfoMap, zipPath, state) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    const urlScreenshots = {};

    output.on('close', () => {
      resolve({
        mode: 'merged',
        file_count: screenshots.length,
        screenshots: Object.values(urlScreenshots).flat()
      });
    });
    archive.on('error', reject);
    archive.pipe(output);

    let processed = 0;
    const addNext = async () => {
      if (state.cancelled) {
        archive.abort();
        return reject(new Error('Task cancelled'));
      }
      if (state.paused) {
        setTimeout(addNext, 200);
        return;
      }
      if (processed >= screenshots.length) {
        const allMeta = [];
        for (const [urlId, shots] of Object.entries(urlScreenshots)) {
          const urlRec = urlInfoMap.get(parseInt(urlId));
          if (urlRec) {
            allMeta.push({
              url_id: urlRec.id,
              url: urlRec.url,
              name: urlRec.name,
              screenshots: shots
            });
          }
        }
        const metaJson = JSON.stringify({
          exported_at: new Date().toISOString(),
          exports: allMeta
        }, null, 2);
        archive.append(metaJson, { name: 'metadata.json' });
        archive.finalize();
        return;
      }

      const shot = screenshots[processed];
      const urlRec = urlInfoMap.get(shot.url_id);
      if (urlRec && fs.existsSync(shot.file_path)) {
        const urlFolder = sanitizeFilename(urlRec.name);
        const dateFolder = new Date(shot.created_at).toISOString().split('T')[0];
        const fileName = path.basename(shot.file_path);
        const entryName = `${urlFolder}/${dateFolder}/${fileName}`;

        await streamFileToZip(archive, shot.file_path, entryName);

        if (!urlScreenshots[shot.url_id]) urlScreenshots[shot.url_id] = [];
        urlScreenshots[shot.url_id].push({
          id: shot.id,
          file_name: fileName,
          path: entryName,
          created_at: shot.created_at,
          width: shot.width,
          height: shot.height,
          size_bytes: fs.existsSync(shot.file_path) ? fs.statSync(shot.file_path).size : 0
        });
      }

      processed++;
      const progress = screenshots.length ? Math.round((processed / screenshots.length) * 100 * 10) / 10 : 0;
      await updateTask(taskId, {
        processed_files: processed,
        total_files: screenshots.length,
        current_file: path.basename(shot.file_path),
        progress
      });
      setImmediate(addNext);
    };
    setImmediate(addNext);
  });
}

function createBundleZip(taskExportDir, zipPaths, metadataPath, outputPath) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputPath);
    const archive = archiver('zip', { zlib: { level: 0 } });

    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);

    for (const zp of zipPaths) {
      const stream = fs.createReadStream(zp);
      archive.append(stream, { name: path.basename(zp) });
    }
    const metaStream = fs.createReadStream(metadataPath);
    archive.append(metaStream, { name: 'metadata.json' });
    archive.finalize();
  });
}

const pendingQueue = [];
let runningCount = 0;

function processNext() {
  while (runningCount < MAX_CONCURRENT && pendingQueue.length > 0) {
    const taskId = pendingQueue.shift();
    runningCount++;
    processTask(taskId).finally(() => {
      runningCount--;
    });
  }
}

async function cleanupTask(taskId) {
  const task = await getTask(taskId);
  if (task) {
    try {
      await updateTask(taskId, {
        status: 'cancelled',
        completed_at: new Date().toISOString()
      });
    } catch (e) {}
    broadcastProgress(taskId, { type: 'cancelled', task: await getTask(taskId) });
  }
  taskState.delete(taskId);
  const taskDir = path.join(EXPORT_DIR, taskId);
  if (fs.existsSync(taskDir)) {
    fs.rmSync(taskDir, { recursive: true, force: true });
  }
}

export async function createExportTask(params) {
  const { urlIds, mode = 'merged', startDate, endDate } = params;
  if (!urlIds || !Array.isArray(urlIds) || urlIds.length === 0) {
    throw new Error('至少需要选择一个URL');
  }

  const taskId = uuidv4();
  const db = await getDb();

  db.prepare(`
    INSERT INTO export_tasks (id, status, mode, url_ids, start_date, end_date)
    VALUES (?, 'pending', ?, ?, ?, ?)
  `).run(taskId, mode, JSON.stringify(urlIds), startDate || null, endDate || null);

  taskState.set(taskId, { cancelled: false, paused: false });
  pendingQueue.push(taskId);
  setImmediate(processNext);

  return getTask(taskId);
}

export async function listExportTasks() {
  const db = await getDb();
  return db.prepare('SELECT * FROM export_tasks ORDER BY created_at DESC LIMIT 50').all();
}

export async function pauseExportTask(taskId) {
  const state = taskState.get(taskId);
  if (state) {
    state.paused = true;
    const task = await updateTask(taskId, { status: 'paused' });
    broadcastProgress(taskId, { type: 'paused', task });
    return task;
  }
  return getTask(taskId);
}

export async function resumeExportTask(taskId) {
  const state = taskState.get(taskId);
  if (state) {
    state.paused = false;
    const task = await updateTask(taskId, { status: 'running' });
    broadcastProgress(taskId, { type: 'resumed', task });
    return task;
  }
  return getTask(taskId);
}

export async function cancelExportTask(taskId) {
  const state = taskState.get(taskId);
  if (state) {
    state.cancelled = true;
    state.paused = false;
  }
  return cleanupTask(taskId);
}

export function subscribeTaskEvents(taskId, res) {
  addSseClient(taskId, res);
}

export async function downloadExport(taskId) {
  const task = await getTask(taskId);
  if (!task) {
    throw new Error('任务不存在');
  }
  if (task.status !== 'completed') {
    throw new Error('任务尚未完成');
  }
  if (task.expired_at && new Date(task.expired_at) < new Date()) {
    throw new Error('下载链接已过期');
  }
  if (!task.download_path || !fs.existsSync(task.download_path)) {
    throw new Error('文件不存在');
  }
  return task;
}

export function getExportDir() {
  return EXPORT_DIR;
}

export function startCleanupJob() {
  setInterval(async () => {
    try {
      const db = await getDb();
      const expired = db.prepare(`
        SELECT id FROM export_tasks
        WHERE expired_at IS NOT NULL AND expired_at < ?
      `).all(new Date().toISOString());

      for (const t of expired) {
        const taskDir = path.join(EXPORT_DIR, t.id);
        if (fs.existsSync(taskDir)) {
          fs.rmSync(taskDir, { recursive: true, force: true });
        }
        db.prepare('DELETE FROM export_tasks WHERE id = ?').run(t.id);
      }
    } catch (err) {
      console.error('Cleanup job error:', err.message);
    }
  }, 60 * 60 * 1000);
}

export { EXPORT_DIR };
