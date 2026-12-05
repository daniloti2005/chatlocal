'use strict';

function broadcastAddresses(interfaces) {
  const addresses = new Set();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.internal || (entry.family !== 'IPv4' && entry.family !== 4)) continue;
      const ip = entry.address.split('.').map(Number);
      const mask = entry.netmask.split('.').map(Number);
      if (ip.length !== 4 || mask.length !== 4) continue;
      const broadcast = ip.map((octet, i) => octet | (255 ^ mask[i])).join('.');
      if (broadcast !== entry.address) addresses.add(broadcast);
    }
  }
  return [...addresses];
}

module.exports = { broadcastAddresses };
