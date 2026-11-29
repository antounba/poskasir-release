// File: pos-backend/utils/machineId.js
const os = require('os');
const crypto = require('crypto');

function getMachineId() {
    const interfaces = os.networkInterfaces();
    const macs = [];
    for (const ifaceList of Object.values(interfaces)) {
        for (const iface of ifaceList || []) {
            if (!iface.internal && iface.mac && iface.mac !== '00:00:00:00:00:00') {
                macs.push(iface.mac.toLowerCase());
            }
        }
    }
    macs.sort();

    const cpus = os.cpus() || [];
    const cpuModel = cpus[0]?.model || 'cpu';
    const seed = process.env.LICENSE_MACHINE_SEED || '';
    const fingerprint = [
        os.hostname(),
        os.platform(),
        os.arch(),
        cpuModel,
        macs[0] || 'no-mac',
        seed
    ].join('|');

    const hash = crypto.createHash('sha256').update(fingerprint).digest('hex').toUpperCase();
    return `POS-${hash.slice(0, 4)}-${hash.slice(4, 8)}-${hash.slice(8, 12)}`;
}

module.exports = { getMachineId };
