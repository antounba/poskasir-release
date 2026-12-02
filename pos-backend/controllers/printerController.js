// File: controllers/printerController.js
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const bcrypt = require('bcryptjs');
const https = require('https');
const db = require('../config/db');

const runExecFile = (cmd, args, timeout = 30000) => new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 10 * 1024 * 1024, timeout }, (error, stdout, stderr) => {
        if (error) {
            reject(new Error(String(stderr || error.message).trim()));
            return;
        }
        resolve(String(stdout || '').trim());
    });
});

// Menjalankan skrip PowerShell via file .ps1 temporer
// Menghindari batas panjang command-line argumen Windows (mencegah error spawn ENAMETOOLONG)
const runPowerShell = async (script, timeout = 30000) => {
    const tmpFile = path.join(os.tmpdir(), `pos_cmd_${Date.now()}_${Math.random().toString(36).slice(2)}.ps1`);
    try {
        fs.writeFileSync(tmpFile, '\ufeff' + script, 'utf8');
        return await runExecFile(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmpFile],
            timeout
        );
    } finally {
        try {
            if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        } catch {
            // Abaikan jika file sedang dibersihkan
        }
    }
};

const THERMAL_NAME_PATTERN = /(pos|kasir|thermal|58|80|bp-?lite|epson\s*tm|xprinter|xp-|rp-|vsc|eppos|panda|blueprint|codesoft|zj-|mpt-|generic\s*\/\s*text)/i;
const VIRTUAL_GDI_PATTERN = /(microsoft print to pdf|xps document writer|onenote|nitro pdf|foxit|adobe pdf|fax)/i;

async function detectSystemPrinters() {
    if (process.platform === 'win32') {
        const printerMap = new Map();
        let defaultPrinter = '';

        try {
            const defOut = await runExecFile('reg.exe', [
                'query',
                'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows',
                '/v',
                'Device'
            ]);
            const defLine = defOut
                .split(/\r?\n/)
                .map(line => line.trim())
                .find(line => /^Device\s+REG_SZ\s+/i.test(line));
            if (defLine) {
                const rawVal = defLine.replace(/^Device\s+REG_SZ\s+/i, '').trim();
                defaultPrinter = rawVal.split(',')[0].trim();
            }
        } catch {
            // Abaikan jika default printer belum diset
        }

        const rawPrintersList = [];
        try {
            const devOut = await runExecFile('reg.exe', [
                'query',
                'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Devices'
            ]);
            for (const rawLine of devOut.split(/\r?\n/)) {
                const line = rawLine.trim();
                if (!line || line.startsWith('HKEY_')) continue;
                const match = line.match(/^(.+?)\s+REG_SZ\s+(.+)$/i);
                if (match) {
                    const name = match[1].trim();
                    const port = match[2].trim();
                    const isRedirected = /\(redirected\s*\d*\)/i.test(name);
                    rawPrintersList.push({ name, port, isRedirected });
                }
            }
        } catch {
            // Lanjut ke HKLM
        }

        try {
            const hklmOut = await runExecFile('reg.exe', [
                'query',
                'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers'
            ]);
            const prefix = 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers\\';
            for (const rawLine of hklmOut.split(/\r?\n/)) {
                const line = rawLine.trim();
                if (line.toUpperCase().startsWith(prefix.toUpperCase())) {
                    const name = line.slice(prefix.length).trim();
                    if (name && !name.includes('\\')) {
                        rawPrintersList.push({ name, port: 'Local', isRedirected: false });
                    }
                }
            }
        } catch {
            // Abaikan
        }

        // Pembersihan & Deduplikasi Printer Sistem:
        // Remote Desktop (RDP) sering meninggalkan puluhan/ratusan printer redirected usang '(redirected N)'.
        // 1. Prioritaskan printer lokal / fisik non-redirected
        // 2. Jika printer lokal sudah ada (misal: "POS-KASIR"), abaikan duplikat redirected-nya ("POS-KASIR (redirected 9)")
        // 3. Jika hanya ada versi redirected, simpan hanya 1 instance per nama dasar printer
        const getBaseName = (n) => n.replace(/\s*\(redirected\s*\d*\)/gi, '').trim();

        // Kumpulkan semua nama lokal (non-redirected)
        const localBaseNames = new Set(
            rawPrintersList.filter(p => !p.isRedirected).map(p => getBaseName(p.name).toLowerCase())
        );

        for (const item of rawPrintersList) {
            const baseLower = getBaseName(item.name).toLowerCase();
            // Jika ada versi lokal dari printer ini, jangan masukkan versi redirected usang
            if (item.isRedirected && localBaseNames.has(baseLower)) {
                continue;
            }

            // Jika belum ada di printerMap, atau ini versi lokal yang menimpa versi redirected
            if (!printerMap.has(item.name)) {
                // Jangan duplikasi printer redirected dengan basis nama yang sama
                const alreadyHasBase = Array.from(printerMap.values()).some(
                    p => getBaseName(p.name).toLowerCase() === baseLower
                );
                if (item.isRedirected && alreadyHasBase) {
                    continue;
                }

                printerMap.set(item.name, {
                    name: item.name,
                    isDefault: item.name.toLowerCase() === defaultPrinter.toLowerCase(),
                    isThermalCandidate: THERMAL_NAME_PATTERN.test(item.name),
                    isRedirected: item.isRedirected,
                    port: item.port
                });
            }
        }

        const sortedDetails = Array.from(printerMap.values()).sort((a, b) => {
            if (a.isRedirected !== b.isRedirected) return a.isRedirected ? 1 : -1;
            if (a.isThermalCandidate !== b.isThermalCandidate) return a.isThermalCandidate ? -1 : 1;
            if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
            return a.name.localeCompare(b.name, 'id-ID');
        });

        const preferredThermal =
            sortedDetails.find(p => !p.isRedirected && p.isThermalCandidate)?.name ||
            sortedDetails.find(p => p.isThermalCandidate)?.name ||
            defaultPrinter ||
            sortedDetails[0]?.name ||
            '';

        return {
            platform: 'windows',
            printers: sortedDetails.map(p => p.name),
            printerDetails: sortedDetails,
            defaultPrinter,
            preferredThermalPrinter: preferredThermal
        };
    }

    return {
        platform: process.platform,
        printers: [],
        printerDetails: [],
        defaultPrinter: '',
        preferredThermalPrinter: ''
    };
}

async function resolveTargetPrinter(requestedPrinter) {
    const cleanRequested = String(requestedPrinter || '').trim();
    const detected = await detectSystemPrinters();
    const list = detected.printers || [];

    const norm = (s) => String(s || '').replace(/[\s\-_]/g, '').toLowerCase();

    if (cleanRequested) {
        const exact = list.find(p => p.toLowerCase() === cleanRequested.toLowerCase());
        if (exact) return exact;
        const normalizedMatch = list.find(p => norm(p) === norm(cleanRequested));
        if (normalizedMatch) return normalizedMatch;
        const baseName = cleanRequested.replace(/\s*\(redirected.*\)$/i, '').trim().toLowerCase();
        const partial = list.find(p => p.toLowerCase().startsWith(baseName) || norm(p).startsWith(norm(baseName)));
        if (partial) return partial;
        return cleanRequested;
    }

    return detected.preferredThermalPrinter || detected.defaultPrinter || list[0] || '';
}

async function setOsDefaultPrinter(printerName) {
    if (process.platform !== 'win32' || !printerName) return false;
    try {
        await runExecFile('rundll32.exe', ['printui.dll,PrintUIEntry', '/y', '/n', printerName]);
        return true;
    } catch {
        const encodedName = Buffer.from(JSON.stringify(printerName), 'utf8').toString('base64');
        await runPowerShell([
            '$ErrorActionPreference = "Stop"',
            `$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedName}')) | ConvertFrom-Json`,
            '(New-Object -ComObject WScript.Network).SetDefaultPrinter([string]$name)'
        ].join('\n'));
        return true;
    }
}

const RAW_PRINTER_CSHARP = `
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
    [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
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

    public static void Send(string name, byte[] bytes, string docName) {
        IntPtr handle;
        if (!OpenPrinter(name, out handle, IntPtr.Zero))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        bool documentStarted = false;
        bool pageStarted = false;
        try {
            DOC_INFO_1 info = new DOC_INFO_1 { pDocName = docName ?? "POS Thermal Job", pDatatype = "RAW" };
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

async function sendRawBytesToWindowsPrinter(printerName, bufferOrHex, docName = 'POS Thermal Receipt', options = {}) {
    const rawBuffer = Buffer.isBuffer(bufferOrHex)
        ? bufferOrHex
        : Buffer.from(String(bufferOrHex || '').replace(/[\s,:-]/g, ''), 'hex');

    if (!rawBuffer.length) {
        throw new Error('Data perintah printer kosong.');
    }

    const tmpDataFile = path.join(os.tmpdir(), `pos_raw_${Date.now()}_${Math.random().toString(36).slice(2)}.bin`);
    fs.writeFileSync(tmpDataFile, rawBuffer);

    const printerJsonB64 = Buffer.from(JSON.stringify(printerName), 'utf8').toString('base64');
    const docJsonB64 = Buffer.from(JSON.stringify(docName), 'utf8').toString('base64');
    const dataFileJsonB64 = Buffer.from(JSON.stringify(tmpDataFile), 'utf8').toString('base64');
    const csharpB64 = Buffer.from(RAW_PRINTER_CSHARP, 'utf8').toString('base64');

    const script = [
        '$ErrorActionPreference = "Stop"',
        `$csCode = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${csharpB64}'))`,
        'Add-Type -TypeDefinition $csCode',
        `$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${printerJsonB64}')) | ConvertFrom-Json`,
        `$docName = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${docJsonB64}')) | ConvertFrom-Json`,
        `$binFile = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${dataFileJsonB64}')) | ConvertFrom-Json`,
        '$bytes = [System.IO.File]::ReadAllBytes($binFile)',
        '[PosRawPrinter]::Send([string]$name, [byte[]]$bytes, [string]$docName)'
    ].join('\n');

    try {
        await runPowerShell(script);
    } finally {
        try {
            if (fs.existsSync(tmpDataFile)) fs.unlinkSync(tmpDataFile);
        } catch {}
    }
}

// Cetak dokumen struk thermal berformat lengkap via Windows GDI PrintDocument (tanpa dialog)
// Menampilkan Logo asli, QR Code asli, Barcode 1D asli, font dinamis, garis putus-putus, dan perataan
async function sendGdiStructuredToWindowsPrinter(printerName, elements, paperWidthMm = 58, docName = 'POS Thermal Receipt') {
    const tmpJsonFile = path.join(os.tmpdir(), `pos_gdi_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(tmpJsonFile, JSON.stringify(elements), 'utf8');

    const printerB64 = Buffer.from(JSON.stringify(printerName), 'utf8').toString('base64');
    const docB64 = Buffer.from(JSON.stringify(docName), 'utf8').toString('base64');
    const jsonFileB64 = Buffer.from(JSON.stringify(tmpJsonFile), 'utf8').toString('base64');
    const is80mm = Number(paperWidthMm) >= 72 || String(paperWidthMm).includes('80');

    const script = [
        '$ErrorActionPreference = "Stop"',
        'Add-Type -AssemblyName System.Drawing',
        `$printerName = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${printerB64}')) | ConvertFrom-Json`,
        `$docName = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${docB64}')) | ConvertFrom-Json`,
        `$jsonPath = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${jsonFileB64}')) | ConvertFrom-Json`,
        '$jsonRaw = [System.IO.File]::ReadAllText($jsonPath, [System.Text.Encoding]::UTF8)',
        '$elements = $jsonRaw | ConvertFrom-Json',
        '$doc = New-Object System.Drawing.Printing.PrintDocument',
        '$doc.DocumentName = [string]$docName',
        '$doc.PrinterSettings.PrinterName = [string]$printerName',
        'if (-not $doc.PrinterSettings.IsValid) { throw "Printer `"$printerName`" tidak valid pada Windows." }',
        '$doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController',
        '$script:elemIndex = 0',
        '$script:baseWidth = ' + (is80mm ? '520' : '360'),
        '$dashPen = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, 1)',
        '$dashPen.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash',
        '$solidPen = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, 1)',
        '$doc.add_PrintPage({',
        '    param($sender, $e)',
        '    $e.Graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit',
        '    $y = 6',
        '    $pageW = $script:baseWidth',
        '    if ($e.PageBounds.Width -gt 60 -and $e.PageBounds.Width -lt 850) { $pageW = [Math]::Min($script:baseWidth, $e.PageBounds.Width - 8) }',
        '    while ($script:elemIndex -lt $elements.Count) {',
        '        $item = $elements[$script:elemIndex]',
        '        $type = [string]$item.type',
        '        $offX = if ($item.offsetXMm) { [Math]::Round([double]$item.offsetXMm * 3.78) } else { 0 }',
        '        $offY = if ($item.offsetYMm) { [Math]::Round([double]$item.offsetYMm * 3.78) } else { 0 }',
        '        if ($type -eq "image" -and $item.base64) {',
        '            try {',
        '                $cleanB64 = [string]$item.base64 -replace "^data:image\/[a-zA-Z0-9+.\/-]+;base64,", ""',
        '                $rawBytes = [Convert]::FromBase64String($cleanB64)',
        '                $ms = New-Object System.IO.MemoryStream($rawBytes, 0, $rawBytes.Length)',
        '                $img = [System.Drawing.Image]::FromStream($ms)',
        '                $reqW = if ($item.widthMm) { [Math]::Round([double]$item.widthMm * 3.78) } else { [Math]::Round($pageW * 0.5) }',
        '                $targetW = [Math]::Max(16, [Math]::Min($pageW - 8, $reqW))',
        '                $targetH = [Math]::Max(10, [Math]::Round(($img.Height / [Math]::Max(1, $img.Width)) * $targetW))',
        '                $align = [string]$item.align',
        '                $x = if ($align -eq "left") { 4 + $offX } elseif ($align -eq "right") { $pageW - $targetW - 4 + $offX } else { [Math]::Floor(($pageW - $targetW) / 2) + $offX }',
        '                $e.Graphics.DrawImage($img, [float]$x, [float]($y + $offY), [float]$targetW, [float]$targetH)',
        '                $y += $targetH + 6 + $offY',
        '                $ms.Dispose()',
        '                $img.Dispose()',
        '            } catch { }',
        '        } elseif ($type -eq "text") {',
        '            $fontName = if ($item.fontFamily -eq "serif") { "Georgia" } else { "Segoe UI" }',
        '            $ptSize = if ($item.fontSize) { [Math]::Max(8.5, [Math]::Min(22, [double]$item.fontSize * 0.9)) } else { 9.5 }',
        '            $style = [System.Drawing.FontStyle]::Regular',
        '            if ($item.bold) { $style = $style -bor [System.Drawing.FontStyle]::Bold }',
        '            if ($item.italic) { $style = $style -bor [System.Drawing.FontStyle]::Italic }',
        '            $font = New-Object System.Drawing.Font($fontName, [float]$ptSize, $style)',
        '            $fmt = New-Object System.Drawing.StringFormat',
        '            $align = [string]$item.align',
        '            if ($align -eq "right") { $fmt.Alignment = [System.Drawing.StringAlignment]::Far } elseif ($align -eq "center") { $fmt.Alignment = [System.Drawing.StringAlignment]::Center } else { $fmt.Alignment = [System.Drawing.StringAlignment]::Near }',
        '            $rect = New-Object System.Drawing.RectangleF(4 + $offX, $y + $offY, $pageW - 8, 400)',
        '            $size = $e.Graphics.MeasureString([string]$item.text, $font, [int]($pageW - 8), $fmt)',
        '            $e.Graphics.DrawString([string]$item.text, $font, [System.Drawing.Brushes]::Black, $rect, $fmt)',
        '            $y += $size.Height + 2 + $offY',
        '            $font.Dispose()',
        '            $fmt.Dispose()',
        '        } elseif ($type -eq "pair") {',
        '            $fontName = "Segoe UI"',
        '            $ptSize = if ($item.fontSize) { [Math]::Max(8.5, [Math]::Min(18, [double]$item.fontSize * 0.9)) } else { 9.5 }',
        '            $style = if ($item.bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }',
        '            $font = New-Object System.Drawing.Font($fontName, [float]$ptSize, $style)',
        '            $leftText = [string]$item.left',
        '            $rightText = [string]$item.right',
        '            $h = $font.GetHeight($e.Graphics) + 2',
        '            $fmtR = New-Object System.Drawing.StringFormat',
        '            $fmtR.Alignment = [System.Drawing.StringAlignment]::Far',
        '            $e.Graphics.DrawString($leftText, $font, [System.Drawing.Brushes]::Black, [float](4 + $offX), [float]($y + $offY))',
        '            $e.Graphics.DrawString($rightText, $font, [System.Drawing.Brushes]::Black, New-Object System.Drawing.RectangleF(4, ($y + $offY), $pageW - 8, $h), $fmtR)',
        '            $y += $h',
        '            $font.Dispose()',
        '            $fmtR.Dispose()',
        '        } elseif ($type -eq "divider") {',
        '            $pen = if ($item.style -eq "solid") { $solidPen } else { $dashPen }',
        '            $e.Graphics.DrawLine($pen, 4, $y + 2, $pageW - 4, $y + 2)',
        '            $y += 6',
        '        } elseif ($type -eq "space") {',
        '            $y += [Math]::Max(4, [int]($item.heightPx || 6))',
        '        }',
        '        $script:elemIndex++',
        '        if ($y -gt $e.PageBounds.Height - 15 -and $script:elemIndex -lt $elements.Count) {',
        '            $e.HasMorePages = $true',
        '            return',
        '        }',
        '    }',
        '    $e.HasMorePages = $false',
        '})',
        '$doc.Print()',
        '$dashPen.Dispose()',
        '$solidPen.Dispose()',
        '$doc.Dispose()'
    ].join('\n');

    try {
        await runPowerShell(script, 30000);
    } finally {
        try {
            if (fs.existsSync(tmpJsonFile)) fs.unlinkSync(tmpJsonFile);
        } catch {}
    }
}

// Bangun byte perintah ESC/POS untuk laci kasir RJ11 4-Pin / 6-Pin
function buildDrawerCommandBuffer(settings = {}) {
    const mode = String(settings.commandMode || 'rj11_4pin').toLowerCase();
    const rawOn = Number(settings.pulseOnMs);
    const rawOff = Number(settings.pulseOffMs);
    const pulseOnMs = Number.isFinite(rawOn) && rawOn >= 10 && rawOn <= 500 ? rawOn : 60;
    const pulseOffMs = Number.isFinite(rawOff) && rawOff >= 20 && rawOff <= 510 ? rawOff : 240;

    if (mode === 'custom_hex') {
        const cleanHex = String(settings.customHex || '1B700019FA').replace(/[\s,:-]/g, '');
        if (/^(?:[0-9a-f]{2}){1,256}$/i.test(cleanHex)) {
            return Buffer.from(cleanHex, 'hex');
        }
    }

    if (mode === 'star') {
        const t1 = Math.max(1, Math.min(255, Math.round(pulseOnMs / 10)));
        const t2 = Math.max(1, Math.min(255, Math.round(pulseOffMs / 10)));
        const pin = Number(settings.pulsePin) === 5 ? 2 : 1;
        return Buffer.from([0x1B, 0x07, pin, t1, t2]);
    }

    const t1 = Math.max(5, Math.min(255, Math.round(pulseOnMs / 2)));
    const t2 = Math.max(10, Math.min(255, Math.round(pulseOffMs / 2)));
    const pulsePin = String(settings.pulsePin || 'both').toLowerCase();

    // Mode RJ11 4-Pin (Universal): Mengirim sinyal ke Pin 2 (m=0) & Pin 5 (m=1) sekaligus
    // sehingga laci kasir 4-pin maupun 6-pin yang dicolok ke port RJ11 printer thermal pasti terbuka.
    if (mode === 'rj11_4pin' || pulsePin === 'both' || pulsePin === '4pin' || pulsePin === '0') {
        return Buffer.from([
            0x1B, 0x70, 0x00, t1, t2,
            0x1B, 0x70, 0x01, t1, t2
        ]);
    }

    const drawerPinMode = Number(pulsePin) === 5 ? 0x01 : 0x00;
    return Buffer.from([0x1B, 0x70, drawerPinMode, t1, t2]);
}

function sanitizeAscii(text) {
    return String(text ?? '')
        .replace(/[\u2013\u2014]/g, '-')
        .replace(/[\u2022\u00B7]/g, '*')
        .replace(/[^\x20-\x7E]/g, '');
}

function formatRp(num) {
    return Number(num || 0).toLocaleString('id-ID');
}

function wrapText(text, width) {
    const clean = sanitizeAscii(text).trim();
    if (!clean) return [];
    const words = clean.split(/\s+/);
    const lines = [];
    let current = '';

    for (const word of words) {
        if (!current) {
            current = word.slice(0, width);
        } else if (current.length + 1 + word.length <= width) {
            current += ` ${word}`;
        } else {
            lines.push(current);
            current = word.slice(0, width);
        }
    }
    if (current) lines.push(current);
    return lines;
}

function centerLine(text, width) {
    const clean = sanitizeAscii(text).trim().slice(0, width);
    const padLeft = Math.max(0, Math.floor((width - clean.length) / 2));
    return ' '.repeat(padLeft) + clean;
}

function pairLine(left, right, width) {
    const l = sanitizeAscii(left);
    const r = sanitizeAscii(right);
    if (l.length + r.length + 1 > width) {
        const maxLeft = Math.max(1, width - r.length - 1);
        return l.slice(0, maxLeft) + ' '.repeat(Math.max(1, width - maxLeft - r.length)) + r;
    }
    return l + ' '.repeat(width - l.length - r.length) + r;
}

function alignText(text, width, align = 'center') {
    const clean = sanitizeAscii(text).trim().slice(0, width);
    if (align === 'left') {
        return clean;
    }
    if (align === 'right') {
        return ' '.repeat(Math.max(0, width - clean.length)) + clean;
    }
    const padLeft = Math.max(0, Math.floor((width - clean.length) / 2));
    return ' '.repeat(padLeft) + clean;
}

function buildThermalReceiptPayload({
    mode,
    transactionData = {},
    template = {},
    openDrawer = false,
    drawerSettings = {},
    logoBase64 = '',
    qrPngBase64 = '',
    barcodePngBase64 = '',
    logoRasterHex = '',
    qrRasterHex = '',
    barcodeRasterHex = ''
}) {
    const paperWidthMm = String(template.paperWidth || '').includes('80') || Number(template.paperWidth) >= 72 ? 80 : 58;
    const cols = paperWidthMm >= 80 ? 48 : 32;
    const divider = '-'.repeat(cols);
    const doubleDivider = '='.repeat(cols);

    const storeInfo = transactionData.storeInfo || {};
    const customer = transactionData.customer || {};
    const user = transactionData.user || {};
    const items = Array.isArray(transactionData.items) ? transactionData.items : [];

    const namaToko = template.storeName || storeInfo.nama_toko || 'TOKO POS KASIR';
    const alamatToko = storeInfo.alamat_toko || '';
    const teleponToko = storeInfo.telepon_toko || '';
    const headerStruk = template.headerText || storeInfo.header_struk || '';
    const footerStruk = template.footerText || storeInfo.footer_struk || 'Barang yang sudah dibeli tidak dapat ditukar/dikembalikan';
    const formatTanggalIndonesia = (value) => {
        const raw = String(value || '').trim();
        if (!raw) return new Date().toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (ymd) return `${ymd[3]}/${ymd[2]}/${ymd[1]}`;
        const dmy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (dmy) return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}/${dmy[3]}`;
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
            return parsed.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' });
        }
        return raw;
    };

    const noFaktur = transactionData.no_faktur || 'KSR-0000';
    const tanggal = formatTanggalIndonesia(transactionData.tanggal);
    const kasirNama = user.name || user.nama || 'Kasir';
    const pelangganNama = customer.nama || 'Umum';
    const metodePembayaran = transactionData.metode_pembayaran || 'Tunai';
    const isCashbon = String(transactionData.status_pembayaran || '').toLowerCase() === 'cashbon'
        || String(metodePembayaran || '').toLowerCase().includes('cashbon');
    const subtotal = Number(transactionData.subtotal || 0);
    const diskon = Number(transactionData.diskon || 0);
    const totalBayar = Number(transactionData.total_bayar || 0);
    const jumlahUang = Number(transactionData.jumlah_uang || 0);
    const kembalian = Number(transactionData.kembalian || 0);

    const logoBuffer = logoRasterHex && /^[0-9a-fA-F]+$/.test(logoRasterHex)
        ? Buffer.from(logoRasterHex, 'hex')
        : null;
    const qrBuffer = qrRasterHex && /^[0-9a-fA-F]+$/.test(qrRasterHex)
        ? Buffer.from(qrRasterHex, 'hex')
        : null;
    const barcodeBuffer = barcodeRasterHex && /^[0-9a-fA-F]+$/.test(barcodeRasterHex)
        ? Buffer.from(barcodeRasterHex, 'hex')
        : null;

    const buildSingleCopy = (copyLabel = '') => {
        const escChunks = [];
        const structuredElements = [];

        const pushEsc = (...bytes) => escChunks.push(Buffer.from(bytes));
        const pushText = (str) => escChunks.push(Buffer.from(`${sanitizeAscii(str)}\r\n`, 'ascii'));

        // ESC/POS Align: 0=Left, 1=Center, 2=Right
        const getEscAlign = (align) => align === 'left' ? 0x00 : align === 'right' ? 0x02 : 0x01;

        const renderQrSection = () => {
            if (template.showQr === false || !noFaktur) return;
            const alignByte = getEscAlign(template.qrAlign || 'center');
            pushEsc(0x1B, 0x61, alignByte);
            if (qrBuffer && qrBuffer.length > 0) {
                escChunks.push(qrBuffer);
                pushEsc(0x0A);
            }
            pushEsc(0x1B, 0x61, 0x00);

            if (qrPngBase64) {
                structuredElements.push({
                    type: 'image',
                    base64: qrPngBase64,
                    widthMm: template.qrSizeMm || 22,
                    align: template.qrAlign || 'center',
                    offsetXMm: template.qrOffsetXMm || 0,
                    offsetYMm: template.qrOffsetYMm || 0
                });
            } else {
                structuredElements.push({
                    type: 'text',
                    text: `[QR: ${noFaktur}]`,
                    align: template.qrAlign || 'center',
                    fontSize: 8.5
                });
            }
        };

        const renderBarcodeSection = () => {
            if (template.showBarcode === false || !noFaktur) return;
            const alignByte = getEscAlign(template.barcodeAlign || 'center');
            pushEsc(0x1B, 0x61, alignByte);
            if (barcodeBuffer && barcodeBuffer.length > 0) {
                escChunks.push(barcodeBuffer);
                pushEsc(0x0A);
            }
            pushEsc(0x1B, 0x61, 0x00);

            if (barcodePngBase64) {
                structuredElements.push({
                    type: 'image',
                    base64: barcodePngBase64,
                    widthMm: template.barcodeWidthMm || 30,
                    heightMm: template.barcodeHeightMm || 8,
                    align: template.barcodeAlign || 'center',
                    offsetXMm: template.barcodeOffsetXMm || 0,
                    offsetYMm: template.barcodeOffsetYMm || 0
                });
            }
        };

        // 1. Initialize printer
        pushEsc(0x1B, 0x40);

        // 2. Cetak Logo Toko (ESC/POS GS v 0 Raster Bitmap & GDI)
        if (template.showLogo !== false && (logoBuffer || logoBase64)) {
            const logoAlign = getEscAlign(template.logoPosition || 'center');
            pushEsc(0x1B, 0x61, logoAlign);
            if (logoBuffer && logoBuffer.length > 0) {
                escChunks.push(logoBuffer);
                pushEsc(0x0A);
            }
            pushEsc(0x1B, 0x61, 0x00);

            if (logoBase64) {
                structuredElements.push({
                    type: 'image',
                    base64: logoBase64,
                    widthMm: template.logoWidthMm || (paperWidthMm >= 80 ? 40 : 28),
                    align: template.logoPosition || 'center',
                    offsetXMm: template.logoOffsetXMm || 0,
                    offsetYMm: template.logoOffsetYMm || 0
                });
            }
        }

        if (copyLabel) {
            pushEsc(0x1B, 0x61, 0x01);
            pushEsc(0x1B, 0x45, 0x01);
            pushText(copyLabel);
            pushEsc(0x1B, 0x45, 0x00);
            pushEsc(0x1B, 0x61, 0x00);
            pushText(divider);

            structuredElements.push({
                type: 'text',
                text: copyLabel,
                align: 'center',
                bold: true,
                fontSize: 9.5
            });
            structuredElements.push({ type: 'divider', style: 'dash' });
        }

        // 3. Nama Toko
        const isStoreNameBig = (template.storeNameFontSize || 13) >= 14;
        const storeAlignEsc = getEscAlign(template.storeNameAlign || 'center');
        pushEsc(0x1B, 0x61, storeAlignEsc);
        if (template.storeNameBold !== false) pushEsc(0x1B, 0x45, 0x01);
        if (isStoreNameBig) pushEsc(0x1D, 0x21, 0x11); // Double width & height

        for (const line of wrapText(namaToko.toUpperCase(), cols)) {
            pushText(line);
        }

        if (isStoreNameBig) pushEsc(0x1D, 0x21, 0x00); // Reset scale
        if (template.storeNameBold !== false) pushEsc(0x1B, 0x45, 0x00);
        pushEsc(0x1B, 0x61, 0x00);

        structuredElements.push({
            type: 'text',
            text: namaToko.toUpperCase(),
            align: template.storeNameAlign || 'center',
            bold: template.storeNameBold !== false,
            fontSize: template.storeNameFontSize || 13,
            offsetXMm: template.storeNameOffsetXMm || 0,
            offsetYMm: template.storeNameOffsetYMm || 0
        });

        // 4. Detail Toko (Alamat & Telp)
        const detailsAlignEsc = getEscAlign(template.storeDetailsAlign || 'center');
        if (template.showStoreDetails !== false && (alamatToko || teleponToko)) {
            pushEsc(0x1B, 0x61, detailsAlignEsc);
            if (alamatToko) {
                for (const line of wrapText(alamatToko, cols)) {
                    pushText(line);
                }
                structuredElements.push({
                    type: 'text',
                    text: alamatToko,
                    align: template.storeDetailsAlign || 'center',
                    fontSize: template.storeDetailsFontSize || 9,
                    offsetXMm: template.storeDetailsOffsetXMm || 0,
                    offsetYMm: template.storeDetailsOffsetYMm || 0
                });
            }
            if (teleponToko) {
                pushText(`Telp: ${teleponToko}`);
                structuredElements.push({
                    type: 'text',
                    text: `Telp: ${teleponToko}`,
                    align: template.storeDetailsAlign || 'center',
                    fontSize: template.storeDetailsFontSize || 9
                });
            }
            pushEsc(0x1B, 0x61, 0x00);
        }

        // 5. Header Struk
        if (template.showHeader !== false && headerStruk) {
            const headerAlignEsc = getEscAlign(template.headerAlign || 'center');
            pushEsc(0x1B, 0x61, headerAlignEsc);
            for (const line of wrapText(headerStruk, cols)) {
                pushText(line);
            }
            pushEsc(0x1B, 0x61, 0x00);

            structuredElements.push({
                type: 'text',
                text: headerStruk,
                align: template.headerAlign || 'center',
                italic: true,
                fontSize: template.headerFontSize || 9
            });
        }

        pushText(divider);
        structuredElements.push({ type: 'divider', style: 'dash' });

        if (template.qrPosition === 'top') {
            renderQrSection();
        }

        // 6. Metadata Transaksi
        if (template.showTransactionInfo !== false) {
            pushText(pairLine(`No: ${noFaktur}`, String(tanggal), cols));
            structuredElements.push({
                type: 'pair',
                left: `No: ${noFaktur}`,
                right: String(tanggal),
                fontSize: template.transInfoFontSize || 9.5,
                offsetXMm: template.transInfoOffsetXMm || 0,
                offsetYMm: template.transInfoOffsetYMm || 0
            });
        }
        if (template.showCashier !== false || template.showCustomerInfo !== false) {
            const left = template.showCashier !== false ? `Kasir: ${kasirNama}` : '';
            const right = template.showCustomerInfo !== false ? `Plg: ${pelangganNama}` : '';
            pushText(pairLine(left, right, cols));
            structuredElements.push({
                type: 'pair',
                left: left,
                right: right,
                fontSize: template.transInfoFontSize || 9.5
            });
        }
        if (template.showPayment !== false && metodePembayaran) {
            pushText(`Metode: ${sanitizeAscii(metodePembayaran)}`);
            structuredElements.push({
                type: 'pair',
                left: `Metode: ${metodePembayaran}`,
                right: '',
                fontSize: template.transInfoFontSize || 9.5
            });
        }

        pushText(divider);
        structuredElements.push({ type: 'divider', style: 'dash' });

        // 7. Daftar Item Barang
        for (const item of items) {
            const itemCode = template.showItemCode && (item.barcode || item.kode_barang)
                ? `[${item.barcode || item.kode_barang}] `
                : '';
            const itemName = `${itemCode}${item.nama || item.nama_barang || 'Barang'}`;

            pushEsc(0x1B, 0x45, 0x01);
            for (const line of wrapText(itemName, cols)) {
                pushText(line);
            }
            pushEsc(0x1B, 0x45, 0x00);

            const itemUnit = template.showItemUnit !== false ? (item.satuan || 'PCS') : '';
            const qtyStr = `${item.qty || item.jumlah || 1} ${itemUnit} x ${formatRp(item.harga_satuan ?? item.harga)}`.trim();
            const subStr = `Rp ${formatRp(item.subtotal ?? item.total)}`;
            pushText(pairLine(`  ${qtyStr}`, subStr, cols));

            structuredElements.push({
                type: 'text',
                text: itemName,
                bold: true,
                align: 'left',
                fontSize: template.itemFontSize || 10,
                offsetXMm: template.itemsOffsetXMm || 0,
                offsetYMm: template.itemsOffsetYMm || 0
            });
            structuredElements.push({
                type: 'pair',
                left: `  ${qtyStr}`,
                right: subStr,
                bold: false,
                fontSize: template.itemFontSize || 10
            });
        }

        pushText(divider);
        structuredElements.push({ type: 'divider', style: 'dash' });

        if (template.qrPosition === 'before_totals') {
            renderQrSection();
        }

        // 8. Ringkasan & Total
        const subtotalLabel = transactionData.subtotal_label || 'Subtotal:';
        const totalLabel = transactionData.total_label || 'TOTAL:';
        const tenderLabel = transactionData.tender_label || 'Bayar:';
        const changeLabel = transactionData.change_label || 'Kembali:';

        pushText(pairLine(subtotalLabel, `Rp ${formatRp(subtotal)}`, cols));
        structuredElements.push({
            type: 'pair',
            left: subtotalLabel,
            right: `Rp ${formatRp(subtotal)}`,
            bold: true,
            fontSize: 10,
            offsetXMm: template.totalsOffsetXMm || 0,
            offsetYMm: template.totalsOffsetYMm || 0
        });

        if (template.showDiscount !== false && diskon > 0) {
            pushText(pairLine('Diskon:', `- Rp ${formatRp(diskon)}`, cols));
            structuredElements.push({
                type: 'pair',
                left: 'Diskon:',
                right: `- Rp ${formatRp(diskon)}`,
                bold: true,
                fontSize: 10
            });
        }

        // TOTAL
        pushEsc(0x1D, 0x21, 0x01); // Double height
        pushEsc(0x1B, 0x45, 0x01); // Bold
        pushText(pairLine(totalLabel, `Rp ${formatRp(totalBayar)}`, cols));
        pushEsc(0x1D, 0x21, 0x00);
        pushEsc(0x1B, 0x45, 0x00);

        structuredElements.push({
            type: 'pair',
            left: totalLabel,
            right: `Rp ${formatRp(totalBayar)}`,
            bold: true,
            fontSize: template.totalFontSize || 13
        });

        if (template.showTender !== false) {
            pushText(pairLine(tenderLabel, `Rp ${formatRp(jumlahUang)}`, cols));
            structuredElements.push({
                type: 'pair',
                left: tenderLabel,
                right: `Rp ${formatRp(jumlahUang)}`,
                bold: true,
                fontSize: 9.5
            });
            if (!transactionData.hide_change) {
                pushText(pairLine(changeLabel, `Rp ${formatRp(kembalian)}`, cols));
                structuredElements.push({
                    type: 'pair',
                    left: changeLabel,
                    right: `Rp ${formatRp(kembalian)}`,
                    bold: true,
                    fontSize: 9.5
                });
            }
        }

        if (transactionData.keterangan) {
            pushText(divider);
            structuredElements.push({ type: 'divider', style: 'dash' });
            for (const line of wrapText(`Ket: ${transactionData.keterangan}`, cols)) {
                pushText(line);
            }
            structuredElements.push({
                type: 'text',
                text: `Ket: ${transactionData.keterangan}`,
                align: 'left',
                fontSize: template.transInfoFontSize || 9.5
            });
        }

        pushText(doubleDivider);
        structuredElements.push({ type: 'divider', style: 'solid' });

        if (template.qrPosition === 'before_footer') {
            renderQrSection();
        }
        if (template.barcodePosition === 'before_footer') {
            renderBarcodeSection();
        }

        // 9. Footer
        if (template.showFooter !== false) {
            const footerAlignEsc = getEscAlign(template.footerAlign || 'center');
            pushEsc(0x1B, 0x61, footerAlignEsc);
            pushEsc(0x1B, 0x45, 0x01);
            pushText('*** TERIMA KASIH ***');
            pushEsc(0x1B, 0x45, 0x00);
            if (footerStruk) {
                for (const line of wrapText(footerStruk, cols)) {
                    pushText(line);
                }
            }
            pushEsc(0x1B, 0x61, 0x00);

            structuredElements.push({
                type: 'text',
                text: '*** TERIMA KASIH ***',
                bold: true,
                align: template.footerAlign || 'center',
                fontSize: template.footerFontSize || 9,
                offsetXMm: template.footerOffsetXMm || 0,
                offsetYMm: template.footerOffsetYMm || 0
            });
            if (footerStruk) {
                structuredElements.push({
                    type: 'text',
                    text: footerStruk,
                    align: template.footerAlign || 'center',
                    fontSize: template.footerFontSize || 9
                });
            }
        }

        if (template.barcodePosition === 'bottom') {
            renderBarcodeSection();
        }
        if (template.qrPosition === 'bottom' || !template.qrPosition) {
            renderQrSection();
        }

        if (isCashbon) {
            pushEsc(0x1B, 0x61, 0x01); // Center
            pushEsc(0x1B, 0x45, 0x01); // Bold on
            pushText('*** CASHBON ***');
            pushText('STATUS PEMBAYARAN: CASHBON');
            pushEsc(0x1B, 0x45, 0x00); // Bold off
            pushEsc(0x1B, 0x61, 0x00); // Left

            structuredElements.push({
                type: 'text',
                text: '*** CASHBON ***',
                bold: true,
                align: 'center',
                fontSize: Math.max(10, Number(template.footerFontSize || 9) + 1)
            });
            structuredElements.push({
                type: 'text',
                text: 'STATUS PEMBAYARAN: CASHBON',
                bold: true,
                align: 'center',
                fontSize: Number(template.footerFontSize || 9)
            });
        }

        // Feed & Cut
        const feedCount = Math.max(1, Math.min(8, Number(template.feedLines) || 3));
        for (let i = 0; i < feedCount; i++) {
            pushText('');
        }
        if (template.autoCut !== false) {
            pushEsc(0x1D, 0x56, 0x42, 0x00);
        }

        structuredElements.push({ type: 'space', heightPx: feedCount * 8 });

        return {
            escBuffer: Buffer.concat(escChunks),
            structuredElements
        };
    };

    const allBuffers = [];
    const allStructured = [];

    if (openDrawer) {
        allBuffers.push(buildDrawerCommandBuffer(drawerSettings));
    }

    const isDuplicate = Boolean(transactionData.isDuplicate) || mode === 'duplicate_thermal' || mode === 'duplicate';

    if (isDuplicate || mode === 'duplicate_thermal') {
        const duplicateCopy = buildSingleCopy('*** DUPLICATE ***');
        allBuffers.push(duplicateCopy.escBuffer);
        allStructured.push(...duplicateCopy.structuredElements);
    } else {
        const single = buildSingleCopy('');
        allBuffers.push(single.escBuffer);
        allStructured.push(...single.structuredElements);
    }

    return {
        paperWidthMm,
        rawBuffer: Buffer.concat(allBuffers),
        structuredElements: allStructured
    };
}

exports.verifyAdminPassword = async (req, res) => {
    try {
        const { password } = req.body;

        if (!password) {
            return res.status(400).json({ success: false, message: 'Password wajib diisi!' });
        }

        const cleanPassword = String(password).trim();

        const [adminRows] = await db.query(
            `SELECT * FROM users WHERE LOWER(role) IN ('admin', 'superadmin', 'administrator', 'owner')`
        );

        for (const adminUser of adminRows) {
            let isMatch = false;
            if (adminUser.password && (adminUser.password.startsWith('$2a$') || adminUser.password.startsWith('$2b$') || adminUser.password.startsWith('$2y$'))) {
                isMatch = await bcrypt.compare(cleanPassword, adminUser.password);
            } else {
                isMatch = (cleanPassword === adminUser.password);
            }

            if (isMatch) {
                return res.json({ success: true, message: 'Password Admin Valid!' });
            }
        }

        return res.status(401).json({ success: false, message: 'Password Admin Salah!' });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

exports.getSystemPrinters = async (req, res) => {
    try {
        const result = await detectSystemPrinters();
        return res.json({
            success: true,
            ...result
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            message: err.message || 'Gagal mendeteksi printer sistem.',
            printers: [],
            printerDetails: [],
            defaultPrinter: '',
            preferredThermalPrinter: ''
        });
    }
};

exports.setDefaultPrinter = async (req, res) => {
    try {
        const printerName = String(req.body?.printerName || '').trim();
        if (!printerName) {
            return res.status(400).json({ success: false, message: 'Nama printer wajib diisi.' });
        }
        await setOsDefaultPrinter(printerName);
        return res.json({
            success: true,
            printer: printerName,
            message: `Printer "${printerName}" berhasil diatur sebagai printer default.`
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            message: err.message || 'Gagal mengatur default printer.'
        });
    }
};

exports.openCashDrawer = async (req, res) => {
    try {
        const targetPrinter = await resolveTargetPrinter(req.body?.printerName);
        if (!targetPrinter) {
            return res.status(400).json({
                success: false,
                message: 'Tidak ada printer thermal yang terdeteksi. Pilih printer thermal di Printer Config terlebih dahulu.'
            });
        }

        const commandBuffer = req.body?.commandHex
            ? Buffer.from(String(req.body.commandHex).replace(/[\s,:-]/g, ''), 'hex')
            : buildDrawerCommandBuffer(req.body?.settings || req.body || {});

        await sendRawBytesToWindowsPrinter(targetPrinter, commandBuffer, 'POS RJ11 Cash Drawer Kick');

        return res.json({
            success: true,
            printer: targetPrinter,
            message: `Perintah buka laci kasir (RJ11) berhasil dikirim ke printer "${targetPrinter}".`
        });
    } catch (err) {
        console.error('Gagal membuka laci kasir via printer thermal:', err);
        return res.status(500).json({
            success: false,
            message: `Gagal membuka laci kasir: ${err.message}`
        });
    }
};

exports.printThermalReceipt = async (req, res) => {
    try {
        const targetPrinter = await resolveTargetPrinter(req.body?.printerName);
        if (!targetPrinter) {
            return res.status(400).json({
                success: false,
                message: 'Printer thermal belum dipilih dan tidak ada printer yang terdeteksi di Windows.'
            });
        }

        const mode = req.body?.mode || 'thermal';
        const transactionData = req.body?.transactionData || {};

        // 1. Ambil template thermal dari tabel nota_template di database sebagai sumber utama
        let dbTemplate = {};
        try {
            const [rows] = await db.query(
                "SELECT settings_json, paper_width FROM nota_template WHERE template_type = 'thermal' LIMIT 1"
            );
            if (rows && rows[0]?.settings_json) {
                dbTemplate = JSON.parse(rows[0].settings_json);
                if (rows[0].paper_width) dbTemplate.paperWidth = rows[0].paper_width;
            }
        } catch (dbErr) {
            console.warn('Gagal membaca nota_template dari database:', dbErr.message);
        }

        // Gabungkan template database dengan parameter request (request overrides)
        const template = { ...dbTemplate, ...(req.body?.template || {}) };

        // 2. Pastikan storeInfo toko terisi lengkap dari tabel settings
        let storeInfo = transactionData.storeInfo || {};
        if (!storeInfo.nama_toko || !storeInfo.alamat_toko) {
            try {
                const [settingRows] = await db.query('SELECT * FROM settings LIMIT 1');
                if (settingRows && settingRows[0]) {
                    storeInfo = { ...settingRows[0], ...storeInfo };
                    transactionData.storeInfo = storeInfo;
                }
            } catch (errSet) {
                console.warn('Gagal membaca settings toko:', errSet.message);
            }
        }

        const openDrawer = Boolean(req.body?.openDrawer);
        const drawerSettings = req.body?.drawerSettings || {};

        let logoBase64 = req.body?.logoBase64 || template.logoBase64 || '';
        if (!logoBase64 && storeInfo.logo_toko) {
            try {
                const cleanRelPath = String(storeInfo.logo_toko).replace(/^[/\\]+/, '');
                const localFilePath = path.join(__dirname, '..', cleanRelPath);
                if (fs.existsSync(localFilePath)) {
                    const mime = cleanRelPath.endsWith('.png') ? 'image/png' : cleanRelPath.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg';
                    logoBase64 = `data:${mime};base64,${fs.readFileSync(localFilePath).toString('base64')}`;
                }
            } catch (errLogo) {
                console.warn('Gagal membaca file logo toko lokal:', errLogo.message);
            }
        }

        const qrPngBase64 = req.body?.qrPngBase64 || template.qrPngBase64 || '';
        const barcodePngBase64 = req.body?.barcodePngBase64 || template.barcodePngBase64 || '';
        const logoRasterHex = req.body?.logoRasterHex || template.logoRasterHex || '';
        const qrRasterHex = req.body?.qrRasterHex || template.qrRasterHex || '';
        const barcodeRasterHex = req.body?.barcodeRasterHex || template.barcodeRasterHex || '';

        const { paperWidthMm, rawBuffer, structuredElements } = buildThermalReceiptPayload({
            mode,
            transactionData,
            template,
            openDrawer,
            drawerSettings,
            logoBase64,
            qrPngBase64,
            barcodePngBase64,
            logoRasterHex,
            qrRasterHex,
            barcodeRasterHex
        });

        const docTitle = `Struk POS ${transactionData.no_faktur || ''}`.trim();

        // Jika printer adalah virtual PDF/XPS, gunakan GDI PrintDocument berformat lengkap; jika printer thermal fisik, coba RAW ESC/POS dengan fallback GDI
        if (VIRTUAL_GDI_PATTERN.test(targetPrinter)) {
            await sendGdiStructuredToWindowsPrinter(targetPrinter, structuredElements, paperWidthMm, docTitle);
        } else {
            try {
                await sendRawBytesToWindowsPrinter(
                    targetPrinter,
                    rawBuffer,
                    docTitle
                );
            } catch (rawError) {
                console.warn('RAW print spooler gagal, mencoba fallback Windows GDI PrintDocument berformat lengkap:', rawError.message);
                await sendGdiStructuredToWindowsPrinter(targetPrinter, structuredElements, paperWidthMm, docTitle);
            }
        }

        return res.json({
            success: true,
            printer: targetPrinter,
            transport: 'direct_thermal',
            drawerOpened: openDrawer,
            message: `Struk berhasil dicetak langsung ke printer thermal "${targetPrinter}".`
        });
    } catch (err) {
        console.error('Gagal mencetak struk thermal langsung:', err);
        return res.status(500).json({
            success: false,
            message: `Gagal mencetak ke printer thermal: ${err.message}`
        });
    }
};

exports.sendWhatsAppFonnte = async (req, res) => {
    try {
        const { targetPhone, message, fonnteToken, token: altToken } = req.body || {};
        if (!targetPhone) {
            return res.status(400).json({ success: false, message: 'Nomor WhatsApp tujuan wajib diisi.' });
        }
        if (!message) {
            return res.status(400).json({ success: false, message: 'Pesan struk WhatsApp kosong.' });
        }

        let token = String(fonnteToken || altToken || '').trim();
        if (!token) {
            const [rows] = await db.query('SELECT fonnte_token FROM settings LIMIT 1').catch(() => [[]]);
            token = String(rows[0]?.fonnte_token || '').trim();
        }
        if (!token) {
            const [botRows] = await db.query('SELECT fonnte_token FROM whatsapp_bot_settings WHERE id = 1 LIMIT 1').catch(() => [[]]);
            token = String(botRows[0]?.fonnte_token || '').trim();
        }

        if (!token) {
            return res.status(400).json({
                success: false,
                message: 'Token Fonnte belum diatur. Silakan atur token WhatsApp Fonnte di menu Pengaturan Toko.'
            });
        }

        let cleanPhone = String(targetPhone).replace(/\D/g, '');
        if (cleanPhone.startsWith('0')) cleanPhone = '62' + cleanPhone.slice(1);
        else if (cleanPhone.startsWith('8')) cleanPhone = '62' + cleanPhone;
        if (cleanPhone.length < 9) {
            return res.status(400).json({ success: false, message: 'Nomor WhatsApp tujuan tidak valid.' });
        }

        const postBody = JSON.stringify({
            target: cleanPhone,
            message: String(message).trim(),
            countryCode: '62'
        });

        const options = {
            hostname: 'api.fonnte.com',
            port: 443,
            path: '/send',
            method: 'POST',
            headers: {
                'Authorization': token,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postBody)
            },
            timeout: 15000
        };

        const result = await new Promise((resolve, reject) => {
            const request = https.request(options, (response) => {
                let data = '';
                response.on('data', chunk => { data += chunk; });
                response.on('end', () => {
                    try {
                        const parsed = JSON.parse(data);
                        resolve({ statusCode: response.statusCode, data: parsed });
                    } catch {
                        resolve({ statusCode: response.statusCode, raw: data });
                    }
                });
            });

            request.on('error', reject);
            request.on('timeout', () => {
                request.destroy();
                reject(new Error('Koneksi ke server Fonnte timeout (15 detik).'));
            });

            request.write(postBody);
            request.end();
        });

        const isFonnteOk = result.statusCode >= 200 && result.statusCode < 300 && result.data && result.data.status === true;
        if (!isFonnteOk) {
            return res.status(400).json({
                success: false,
                message: result.data?.reason || result.data?.detail || result.data?.message || `Gagal mengirim WhatsApp via Fonnte (HTTP ${result.statusCode || 'ERR'}).`,
                fonnte: result.data || result.raw || null
            });
        }

        return res.json({
            success: true,
            message: `Struk transaksi berhasil dikirim ke WhatsApp ${cleanPhone}.`,
            fonnte: result.data
        });
    } catch (error) {
        console.error('Error sendWhatsAppFonnte:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Gagal mengirim pesan WhatsApp via Fonnte.'
        });
    }
};
