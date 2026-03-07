const XLSX = require('xlsx');

/**
 * Parse Excel file and extract employee records
 * Expected columns: A(STT), B(TEN), C(Gioi tinh), D(Ngay sinh), E(Dia chi), F(CCCD), G(Ngay cap), H(Co gia tri den)
 */
function parseExcel(filePath) {
    const workbook = XLSX.readFile(filePath);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];

    // Convert to JSON with header row
    const rawData = XLSX.utils.sheet_to_json(sheet, { header: 1 });

    if (rawData.length < 2) {
        throw new Error('Excel file is empty or has no data rows');
    }

    const records = [];

    // Skip header row (index 0), process data rows
    for (let i = 1; i < rawData.length; i++) {
        const row = rawData[i];
        if (!row || row.length === 0) continue;

        // Skip empty rows (check if name or CCCD exists)
        const name = row[1]; // Column B - TEN
        const cccd = row[5]; // Column F - CCCD
        if (!name && !cccd) continue;

        const record = {
            stt: row[0] || i,
            name: String(name || '').trim(),
            gender: normalizeGender(String(row[2] || '').trim()),
            birthday: formatDate(row[3]),
            address: String(row[4] || '').trim(),
            idCode: String(cccd || '').trim(),
            effectiveStartDate: formatDate(row[6]),
            effectiveEndDate: formatDate(row[7])
        };

        records.push(record);
    }

    return records;
}

/**
 * Normalize gender value
 */
function normalizeGender(gender) {
    const lower = gender.toLowerCase();
    if (lower === 'nam' || lower === 'male' || lower === '男') return 'nam(男)';
    if (lower === 'nữ' || lower === 'nu' || lower === 'female' || lower === '女') return 'nữ(女)';
    return gender;
}

/**
 * Format date from Excel serial number or string to YYYY/MM/DD
 */
function formatDate(value) {
    if (!value) return '';

    // If it's an Excel serial date number
    if (typeof value === 'number') {
        const date = excelDateToJS(value);
        return formatDateObj(date);
    }

    // If it's already a string
    const str = String(value).trim();

    // DD/MM/YYYY
    const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmyMatch) {
        // If first part is > 12, it must be DD. If second part > 12, it must be MM in a MM/DD/YYYY format.
        // But usually in VN, it's DD/MM/YYYY.
        let [, p1, p2, y] = dmyMatch;
        let d = p1, m = p2;
        if (parseInt(p1) <= 12 && parseInt(p2) > 12) {
            // It's MM/DD/YYYY
            m = p1;
            d = p2;
        }
        return `${y}/${m.padStart(2, '0')}/${d.padStart(2, '0')}`;
    }

    // YYYY/MM/DD or YYYY-MM-DD
    const ymdMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (ymdMatch) {
        const [, y, m, d] = ymdMatch;
        return `${y}/${m.padStart(2, '0')}/${d.padStart(2, '0')}`;
    }

    return str;
}

function excelDateToJS(serial) {
    // Excel date serial number to JS Date
    const utc_days = Math.floor(serial - 25569);
    const date = new Date(utc_days * 86400 * 1000);
    return date;
}

function formatDateObj(date) {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const d = String(date.getUTCDate()).padStart(2, '0');
    return `${y}/${m}/${d}`;
}

module.exports = { parseExcel };
