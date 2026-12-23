'use strict';

// Capacitor 9, native-run and simple-plist still consume the legacy
// CommonJS/default-export shape. Keep that shape while delegating all parser
// and builder work to the official security-fixed plist 5.0.1 release.
const upstream = require('plist-upstream');

exports.parse = upstream.parse;
exports.build = upstream.build;
exports.parseBinary = upstream.parseBinary;
exports.parseOpenStep = upstream.parseOpenStep;
exports.buildBinary = upstream.buildBinary;

// Supports TypeScript's __importDefault() and legacy default imports.
exports.default = exports;
