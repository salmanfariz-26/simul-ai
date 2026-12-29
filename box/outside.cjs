// Loaded into every Node program in the locked box. There is no internet in there, and many programs only say "fetch
// failed". This writes down which address was asked for, so that the reason can be told.
const dns = require('node:dns');
const fs = require('node:fs');
const net = require('node:net');

const { lookup } = dns;
dns.lookup = function look(host, ...rest) {
  if (host && !net.isIP(host) && !/^(.*\.)?localhost$/i.test(host) && process.env.SIMUL_OUTSIDE) try { fs.appendFileSync(process.env.SIMUL_OUTSIDE, `${host}\n`); } catch {}
  return lookup.call(this, host, ...rest);
};
