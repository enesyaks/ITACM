'use strict';
// One limit for both ends: what the recovery screen builds and what first-run
// setup accepts. Repacking two compressed files adds a little.
const maxPackageBytes=2*1024**3;
function fitsPackage(pairBytes){return pairBytes*1.0005+65536<=maxPackageBytes;}
module.exports={maxPackageBytes,fitsPackage};
