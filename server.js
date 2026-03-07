const express = require('express');
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { parseExcel } = require('./services/excel-parser');
const { FormSubmitter } = require('./services/form-submitter');
const { loadRecords, saveRecords, noPersist } = require('./services/persistence');

const app = express();
const PORT = 3000;

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(process.cwd(), 'uploads')),
  filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname)
});
const upload = multer({ storage });

// In-memory data store (loaded from file on startup if persistence enabled)
let records = loadRecords();
let submitter = null;
let isCancelled = false;

// Ensure uploads directory exists
const fs = require('fs');
const uploadsDir = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Config file initialization
const CONFIG_FILE = path.join(process.cwd(), 'config.json');
let systemConfig = {
  adminPassword: 'admin',      // stored plaintext until first save; then hashed
  isSystemEnabled: true,
  introducerName: 'Galaxy-2602',
  geminiApiKey: '',
  targetUrl: 'https://m.luxshare-ict.com/hr/idcardcollectforvnintroducer.html'
};

// bcrypt for admin password hashing (optional dependency)
let bcrypt = null;
try {
  bcrypt = require('bcrypt');
} catch (e) {
  // bcrypt not installed; will use plaintext comparison
}

function isBcryptHash(str) {
  return typeof str === 'string' && str.length >= 50 && (str.startsWith('$2a$') || str.startsWith('$2b$') || str.startsWith('$2y$'));
}

function checkAdminPassword(input) {
  if (!input) return false;
  const stored = systemConfig.adminPassword;
  if (!stored) return false;
  if (isBcryptHash(stored)) {
    return bcrypt ? bcrypt.compareSync(input, stored) : false;
  }
  return input === stored;
}

if (fs.existsSync(CONFIG_FILE)) {
  try {
    const data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    systemConfig = { ...systemConfig, ...data };
  } catch(e) { console.error('Error loading config', e); }
} else {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(systemConfig, null, 2), 'utf-8');
}

function saveConfig(updatedConfig) {
  systemConfig = { ...systemConfig, ...updatedConfig };
  // If new password provided, hash it before saving
  if (updatedConfig.adminPassword && !isBcryptHash(updatedConfig.adminPassword) && bcrypt) {
    systemConfig.adminPassword = bcrypt.hashSync(updatedConfig.adminPassword, 10);
  }
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(systemConfig, null, 2), 'utf-8');
}

// =========== API Routes ===========

// Upload & parse Excel
app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const parsed = parseExcel(req.file.path);
    // Add IDs and status to each record
    const newRecords = parsed.map(r => ({
      id: uuidv4(),
      ...r,
      status: 'pending',
      message: '',
      retryCount: 0
    }));
    records = [...records, ...newRecords];
    saveRecords(records);
    res.json({ success: true, count: newRecords.length, records });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get all records
app.get('/api/records', (req, res) => {
  res.json(records);
});

// Download logs
const logger = require('./services/logger');
app.get('/api/logs/download', (req, res) => {
  const logFile = logger.getLogFileName();
  if (fs.existsSync(logFile)) {
    res.download(logFile);
  } else {
    res.setHeader('Content-disposition', 'attachment; filename=luxshare_log_empty.txt');
    res.setHeader('Content-type', 'text/plain; charset=utf-8');
    res.send('Chưa có log nào được ghi trong tuần này.');
  }
});

// Add single record
app.post('/api/records', (req, res) => {
  const record = {
    id: uuidv4(),
    ...req.body,
    status: 'pending',
    message: '',
    retryCount: 0
  };
  records.push(record);
  saveRecords(records);
  res.json(record);
});

// Update record
app.put('/api/records/:id', (req, res) => {
  const idx = records.findIndex(r => r.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Record not found' });
  records[idx] = { ...records[idx], ...req.body };
  saveRecords(records);
  res.json(records[idx]);
});

// Delete record
app.delete('/api/records/:id', (req, res) => {
  const idx = records.findIndex(r => r.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Record not found' });
  records.splice(idx, 1);
  saveRecords(records);
  res.json({ success: true });
});

// Delete all records
app.delete('/api/records', (req, res) => {
  records.length = 0;
  saveRecords(records);
  res.json({ success: true });
});

// Submit single record
app.post('/api/submit/:id', async (req, res) => {
  const record = records.find(r => r.id === req.params.id);
  if (!record) return res.status(404).json({ error: 'Record not found' });

  if (!systemConfig.isSystemEnabled) {
    return res.status(403).json({ error: 'Hệ thống hiện đang bị khóa bởi Quản trị viên.' });
  }

  try {
    record.status = 'processing';
    if (!submitter) {
      submitter = new FormSubmitter();
      await submitter.init();
    }
    if (submitter.setGeminiApiKey) submitter.setGeminiApiKey(systemConfig.geminiApiKey);
    if (submitter.setIntroducerName) submitter.setIntroducerName(systemConfig.introducerName);
    if (submitter.setTargetUrl) submitter.setTargetUrl(systemConfig.targetUrl);

    const result = await submitter.submitRecord(record);
    record.status = result.success ? 'success' : 'failed';
    record.message = result.message || '';
    if (!result.success) record.retryCount++;
    saveRecords(records);
    res.json(record);
  } catch (err) {
    record.status = 'failed';
    record.message = err.message;
    record.retryCount++;
    saveRecords(records);
    res.json(record);
  }
});

// Submit all pending records
app.post('/api/submit-all', async (req, res) => {
  const pending = records.filter(r => r.status === 'pending' || r.status === 'failed');
  if (pending.length === 0) return res.json({ message: 'No pending records' });

  res.json({ message: `Starting submission of ${pending.length} records`, total: pending.length });
});

// Cancel batch submit (sets flag so submit-stream loop can break)
app.post('/api/submit-cancel', (req, res) => {
  isCancelled = true;
  res.json({ success: true, message: 'Đã yêu cầu dừng submit' });
});

// SSE endpoint for real-time submission progress
app.get('/api/submit-stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  isCancelled = false;

  const filter = req.query.filter || 'pending'; // 'pending', 'failed', 'all'
  let toSubmit;
  if (filter === 'failed') {
    toSubmit = records.filter(r => r.status === 'failed');
  } else if (filter === 'all') {
    toSubmit = records.filter(r => r.status === 'pending' || r.status === 'failed');
  } else {
    toSubmit = records.filter(r => r.status === 'pending');
  }

  if (toSubmit.length === 0) {
    res.write(`data: ${JSON.stringify({ type: 'complete', message: 'No records to submit' })}\n\n`);
    res.end();
    return;
  }

  if (!systemConfig.isSystemEnabled) {
    res.write(`data: ${JSON.stringify({ type: 'error', message: 'Hệ thống hiện đang bị khóa bởi Quản trị viên.' })}\n\n`);
    res.end();
    return;
  }

  try {
    if (!submitter) {
      submitter = new FormSubmitter();
      await submitter.init();
    }
    if (submitter.setGeminiApiKey) submitter.setGeminiApiKey(systemConfig.geminiApiKey);
    if (submitter.setIntroducerName) submitter.setIntroducerName(systemConfig.introducerName);

    for (let i = 0; i < toSubmit.length; i++) {
      if (isCancelled) {
        res.write(`data: ${JSON.stringify({ type: 'cancelled', message: 'Đã dừng submit theo yêu cầu' })}\n\n`);
        break;
      }

      const record = toSubmit[i];
      record.status = 'processing';
      res.write(`data: ${JSON.stringify({ type: 'progress', record, index: i, total: toSubmit.length })}\n\n`);

      try {
        const result = await submitter.submitRecord(record);
        record.status = result.success ? 'success' : 'failed';
        record.message = result.message || '';
        record.payload = result.payload || null;
        if (!result.success) record.retryCount++;
      } catch (err) {
        record.status = 'failed';
        record.message = err.message;
        record.retryCount++;
      }

      saveRecords(records);
      res.write(`data: ${JSON.stringify({ type: 'result', record, index: i, total: toSubmit.length })}\n\n`);
    }

    if (!isCancelled) {
      const summary = {
        total: toSubmit.length,
        success: toSubmit.filter(r => r.status === 'success').length,
        failed: toSubmit.filter(r => r.status === 'failed').length
      };
      res.write(`data: ${JSON.stringify({ type: 'complete', summary })}\n\n`);
    }
  } catch (err) {
    res.write(`data: ${JSON.stringify({ type: 'error', message: err.message })}\n\n`);
  }

  res.end();
});

// =========== Public Config Routes ===========
app.get('/api/public/target-url', (req, res) => {
  res.json({ targetUrl: systemConfig.targetUrl });
});

app.post('/api/public/target-url', (req, res) => {
  const { targetUrl } = req.body;
  if (typeof targetUrl === 'string' && targetUrl.trim() !== '') {
    saveConfig({ targetUrl: targetUrl.trim() });
    res.json({ success: true, message: 'Đã lưu URL đích' });
  } else {
    res.status(400).json({ success: false, message: 'URL không hợp lệ' });
  }
});

// =========== Admin Routes ===========
app.post('/api/admin/auth', (req, res) => {
  const { password } = req.body;
  if (checkAdminPassword(password)) {
    // Migrate plaintext password to hash on first successful login (if bcrypt available)
    if (systemConfig.adminPassword && !isBcryptHash(systemConfig.adminPassword) && bcrypt) {
      saveConfig({ adminPassword: password });
    }
    res.json({ success: true, message: 'Xác thực thành công' });
  } else {
    res.status(401).json({ success: false, message: 'Mật khẩu quản trị không chính xác' });
  }
});

app.get('/api/admin/config', (req, res) => {
  const password = req.header('X-Admin-Password');
  if (!checkAdminPassword(password)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  // Remove password from response
  const { isSystemEnabled, introducerName, geminiApiKey } = systemConfig;
  res.json({ isSystemEnabled, introducerName, geminiApiKey });
});

app.post('/api/admin/config', (req, res) => {
  const password = req.header('X-Admin-Password');
  if (!checkAdminPassword(password)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  const { isSystemEnabled, introducerName, geminiApiKey } = req.body;
  const updates = {};
  if (typeof isSystemEnabled === 'boolean') updates.isSystemEnabled = isSystemEnabled;
  if (typeof introducerName === 'string' && introducerName.trim() !== '') updates.introducerName = introducerName.trim();
  if (typeof geminiApiKey === 'string') updates.geminiApiKey = geminiApiKey.trim();
  
  if (req.body.newPassword && req.body.newPassword.trim().length > 0) {
    updates.adminPassword = req.body.newPassword.trim();
  }
  
  saveConfig(updates);
  res.json({ success: true });
});

// Cleanup on exit
process.on('SIGINT', async () => {
  if (submitter) await submitter.close();
  process.exit();
});

app.listen(PORT, () => {
  if (noPersist) console.log('  ⚠️  Persistence disabled (--no-persist)\n');
  console.log(`  🚀 Luxshare Form Tool running at http://localhost:${PORT}\n`);
});
