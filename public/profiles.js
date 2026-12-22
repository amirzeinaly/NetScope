// Ready-made network profiles.
const profile = (name, down, up, latency, jitter = 0, more = {}) => ({ name, down, up, latency, jitter, requestDelay: 0, responseDelay: 0, timeout: 0, failRate: 0, dropRate: 0, offline: false, ...more });
// Speeds in kbit/s, 0 is unlimited. Typical values, not measurements of a certain network.
export const PROFILES = {
  offline: profile('Offline', 0, 0, 0, 0, { offline: true }), 'slow-2g': profile('Slow 2G', 50, 20, 2000, 400), 'fast-2g': profile('Fast 2G', 150, 80, 800, 150), 'slow-3g': profile('Slow 3G', 400, 400, 400, 80), 'fast-3g': profile('Fast 3G', 1600, 750, 150, 40), '4g': profile('4G', 12_000, 5000, 60, 15), '5g': profile('5G', 100_000, 30_000, 20, 5),
  'slow-wifi': profile('Slow Wi-Fi', 2000, 1000, 80, 60), unstable: profile('Unstable network', 3000, 1000, 200, 600, { failRate: 10, dropRate: 10 }), latency: profile('High latency', 0, 0, 1500, 200),
};
