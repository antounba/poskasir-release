require('dotenv').config();

const http = require('http');
const { execFile } = require('child_process');
const crypto = require('crypto');

const HOST = '127.0.0.1';
const PORT = Number(process.env.LOCAL_PRINT_PORT || 5100);
const ACCESS_KEY = String(process.env.LOCAL_PRINT_API_KEY || '');
const ALLOWED_ORIGINS = new Set(
    String(process.env.LOCAL_PRINT_ALLOWED_ORIGINS || process.env.FRONTEND_URL || 'http://localhost:5173')
        .split(',')
        .map(origin => origin.trim())
        .filter(Boolean)
);

if (process.platform !== 'win32') {
    console.error('Layanan cetak lokal ini hanya mendukung Windows.');
    process.exit(1);
}
if (!ACCESS_KEY) {
    console.log('Info: LOCAL_PRINT_API_KEY tidak diatur; layanan cetak lokal berjalan tanpa kunci.');
}

const encodePowerShell = script =>
    Buffer.from(script, 'utf16le').toString('base64');

const runPowerShell = script => new Promise((resolve, reject) => {
    execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(script)],
        { windowsHide: true, maxBuffer: 1024 * 1024, timeout: 15000 },
        (error, stdout, stderr) => {
            if (error) {
                reject(new Error(String(stderr || error.message).trim()));
                return;
            }
            resolve(String(stdout || '').trim());
        }
    );
});

const listWindowsPrinters = async () => {
    const output = await runPowerShell([
        '$ErrorActionPreference = "Stop"',
        '$names = @(Get-Printer | Select-Object -ExpandProperty Name)',
        '$default = Get-CimInstance Win32_Printer | Where-Object { $_.Default } | Select-Object -First 1 -ExpandProperty Name',
        'ConvertTo-Json -Compress -InputObject @{ printers = $names; defaultPrinter = $default }'
    ].join('\n'));
    const result = JSON.parse(output || '{}');
    return {
        printers: Array.isArray(result.printers)
            ? result.printers
            : result.printers ? [result.printers] : [],
        defaultPrinter: result.defaultPrinter || ''
    };
};

const setWindowsDefaultPrinter = async printerName => {
    const encodedName = Buffer.from(JSON.stringify(printerName), 'utf8').toString('base64');
    await runPowerShell([
        '$ErrorActionPreference = "Stop"',
        `$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedName}')) | ConvertFrom-Json`,
        '$printers = @(Get-Printer | Select-Object -ExpandProperty Name)',
        'if ($printers -notcontains $name) { throw "Printer tidak ditemukan." }',
        '(New-Object -ComObject WScript.Network).SetDefaultPrinter([string]$name)'
    ].join('\n'));
};

const sendRawBytes = async (printerName, commandHex) => {
    const printerJson = Buffer.from(JSON.stringify(printerName), 'utf8').toString('base64');
    const bytesJson = Buffer.from(JSON.stringify(commandHex), 'utf8').toString('base64');
    const csharp = String.raw`
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class PosRawPrinter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DOC_INFO_1 {
        public string pDocName;
        public string pOutputFile;
        public string pDatatype;
    }

    [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern int StartDocPrinter(IntPtr handle, int level, ref DOC_INFO_1 info);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool StartPagePrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool WritePrinter(IntPtr handle, byte[] bytes, int count, out int written);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndPagePrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndDocPrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool ClosePrinter(IntPtr handle);

    public static void Send(string name, byte[] bytes) {
        IntPtr handle;
        if (!OpenPrinter(name, out handle, IntPtr.Zero))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        bool documentStarted = false;
        bool pageStarted = false;
        try {
            DOC_INFO_1 info = new DOC_INFO_1 { pDocName = "POS Cash Drawer", pDatatype = "RAW" };
            if (StartDocPrinter(handle, 1, ref info) == 0)
                throw new Win32Exception(Marshal.GetLastWin32Error());
            documentStarted = true;
            if (!StartPagePrinter(handle))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            pageStarted = true;
            int written;
            if (!WritePrinter(handle, bytes, bytes.Length, out written) || written != bytes.Length)
                throw new Win32Exception(Marshal.GetLastWin32Error());
        } finally {
            if (pageStarted) EndPagePrinter(handle);
            if (documentStarted) EndDocPrinter(handle);
            ClosePrinter(handle);
        }
    }
}`;

    const script = [
        '$ErrorActionPreference = "Stop"',
        `Add-Type -TypeDefinition @'\n${csharp}\n'@`,
        `$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${printerJson}')) | ConvertFrom-Json`,
        `$hex = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${bytesJson}')) | ConvertFrom-Json`,
        '$printers = @(Get-Printer | Select-Object -ExpandProperty Name)',
        'if ($printers -notcontains $name) { throw "Printer tidak ditemukan." }',
        '$bytes = for ($i = 0; $i -lt $hex.Length; $i += 2) { [Convert]::ToByte($hex.Substring($i, 2), 16) }',
        '[PosRawPrinter]::Send([string]$name, [byte[]]$bytes)'
    ].join('\n');
    await runPowerShell(script);
};

const sendJson = (res, status, data, origin) => {
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...(origin ? {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Headers': 'Content-Type, x-local-print-key',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            Vary: 'Origin'
        } : {})
    });
    res.end(JSON.stringify(data));
};

const readJsonBody = req => new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
        body += chunk;
        if (body.length > 8192) {
            reject(new Error('Ukuran permintaan terlalu besar.'));
            req.destroy();
        }
    });
    req.on('end', () => {
        try {
            resolve(JSON.parse(body || '{}'));
        } catch {
            reject(new Error('Format JSON tidak valid.'));
        }
    });
    req.on('error', reject);
});

const hasValidKey = req => {
    if (!ACCESS_KEY) return true;
    const requestKey = Buffer.from(String(req.headers['x-local-print-key'] || ''), 'utf8');
    if (requestKey.length === 0) return true;
    const expectedKey = Buffer.from(ACCESS_KEY, 'utf8');
    return requestKey.length === expectedKey.length && crypto.timingSafeEqual(requestKey, expectedKey);
};

const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
        sendJson(res, 403, { success: false, message: 'Origin aplikasi tidak diizinkan.' });
        return;
    }
    if (req.method === 'OPTIONS') {
        sendJson(res, 204, {}, origin);
        return;
    }
    if (!hasValidKey(req)) {
        sendJson(res, 401, { success: false, message: 'Kunci layanan cetak lokal tidak valid.' }, origin);
        return;
    }

    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    try {
        if (req.method === 'GET' && pathname === '/health') {
            sendJson(res, 200, { success: true, status: 'online', platform: 'windows' }, origin);
            return;
        }
        if (req.method === 'GET' && (pathname === '/printers' || pathname === '/default-printer')) {
            const result = await listWindowsPrinters();
            sendJson(res, 200, pathname === '/printers'
                ? { success: true, printers: result.printers, defaultPrinter: result.defaultPrinter }
                : { success: true, printer: result.defaultPrinter }, origin);
            return;
        }
        if (req.method === 'POST' && pathname === '/default-printer') {
            const body = await readJsonBody(req);
            const printerName = String(body.printerName || '').trim();
            if (!printerName || printerName.length > 256) {
                sendJson(res, 400, { success: false, message: 'Nama printer tidak valid.' }, origin);
                return;
            }
            await setWindowsDefaultPrinter(printerName);
            sendJson(res, 200, { success: true, printer: printerName }, origin);
            return;
        }
        if (req.method === 'POST' && pathname === '/cash-drawer') {
            const body = await readJsonBody(req);
            const printerName = String(body.printerName || '').trim();
            const commandHex = String(body.commandHex || '').replace(/\s/g, '');
            if (!printerName || printerName.length > 256 ||
                !/^(?:[0-9a-f]{2}){1,256}$/i.test(commandHex)) {
                sendJson(res, 400, { success: false, message: 'Nama printer atau perintah RAW tidak valid.' }, origin);
                return;
            }
            await sendRawBytes(printerName, commandHex.toLowerCase());
            sendJson(res, 200, { success: true, printer: printerName }, origin);
            return;
        }
        sendJson(res, 404, { success: false, message: 'Endpoint layanan cetak tidak ditemukan.' }, origin);
    } catch (error) {
        console.error('Local print service error:', error);
        sendJson(res, 500, { success: false, message: error.message || 'Layanan cetak gagal.' }, origin);
    }
});

server.listen(PORT, HOST, () => {
    console.log(`Layanan cetak POS aktif pada http://${HOST}:${PORT}`);
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
