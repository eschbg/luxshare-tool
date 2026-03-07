const fs = require('fs');
const path = require('path');

function getWeekNumber(d) {
    const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay()||7));
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(),0,1));
    const weekNo = Math.ceil(( ( (date - yearStart) / 86400000) + 1)/7);
    return [date.getUTCFullYear(), weekNo];
}

function getLogFileName() {
    const [year, week] = getWeekNumber(new Date());
    return path.join(process.cwd(), 'logs', `luxshare_log_${year}_W${week.toString().padStart(2, '0')}.txt`);
}

function writeLog(level, message, data = null) {
    try {
        const timestamp = new Date().toLocaleString('vi-VN');
        const logsDir = path.join(process.cwd(), 'logs');
        if (!fs.existsSync(logsDir)) {
            fs.mkdirSync(logsDir, { recursive: true });
        }
        
        let logLine = `[${timestamp}] [${level}] ${message}\n`;
        if (data) {
            if (typeof data === 'object') {
                logLine += JSON.stringify(data, null, 2) + '\n';
            } else {
                logLine += data + '\n';
            }
        }
        
        fs.appendFileSync(getLogFileName(), logLine + '---------------------------------------------------\n');
    } catch (err) {
        console.error('Failed to write log:', err);
    }
}

module.exports = {
    info: (msg, data) => writeLog('INFO', msg, data),
    error: (msg, data) => writeLog('ERROR', msg, data),
    success: (msg, data) => writeLog('SUCCESS', msg, data),
    getLogFileName
};
