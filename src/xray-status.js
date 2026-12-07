'use strict';
// Xray data-plane status. Phase 1 has no Xray integration: this module exists
// so later phases have one place to ask, and it must NEVER report running or
// healthy until Phase 2 proves the data plane on Enzonic Deploy.
function getXrayStatus() {
  return {
    available: false,
    state: 'unavailable',
    reason: 'xray integration not yet implemented (Phase 2)',
  };
}

module.exports = { getXrayStatus };
