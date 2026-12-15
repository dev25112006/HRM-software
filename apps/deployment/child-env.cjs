'use strict';

function childEnvironment(parentEnvironment, overrides = {}) {
  return { ...parentEnvironment, ...overrides };
}

module.exports = { childEnvironment };
