const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(process.cwd(), 'data');
const RECORDS_FILE = path.join(DATA_DIR, 'records.json');

const noPersist = process.argv.includes('--no-persist') || process.env.NO_PERSIST === '1';

function loadRecords() {
  if (noPersist) return [];
  try {
    if (fs.existsSync(RECORDS_FILE)) {
      const data = fs.readFileSync(RECORDS_FILE, 'utf-8');
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (err) {
    console.error('  [Persistence] Error loading records:', err.message);
  }
  return [];
}

function saveRecords(records) {
  if (noPersist || !Array.isArray(records)) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(RECORDS_FILE, JSON.stringify(records, null, 2), 'utf-8');
  } catch (err) {
    console.error('  [Persistence] Error saving records:', err.message);
  }
}

module.exports = {
  loadRecords,
  saveRecords,
  noPersist
};
