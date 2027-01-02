// Preload for plain Node: a require of the provider named by AM_FAIL_PROVIDER
// fails as a missing file or package would.
const Module = require('node:module')
const failing = process.env.AM_FAIL_PROVIDER
const load = Module._load
Module._load = function (request, ...rest) {
  if (failing && (request === failing || request.endsWith(`/${failing}`))) {
    throw Object.assign(new Error(`Cannot find module '${request}'`), { code: 'MODULE_NOT_FOUND' })
  }
  return load.call(this, request, ...rest)
}
