// A file path for a command line a POSIX shell runs (Claude Code runs hook commands with one): forward
// slashes, between double quotes, with the four characters that keep a meaning there escaped. A
// backslash is escaped first, so a name that has one (or ends in one) can't undo the escapes after it.
const path = require('path');

function shellPath(p, sep = path.sep) {
  return '"' + p.split(sep).join('/').replace(/[\\"$`]/g, '\\$&') + '"';
}

module.exports = { shellPath };
