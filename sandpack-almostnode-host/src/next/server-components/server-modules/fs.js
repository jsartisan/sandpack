const fs = require("node:fs");

// almostnode's versions ignore `throwIfNoEntry`
const withThrowIfNoEntry =
  (stat) =>
  (path, options = {}) => {
    try {
      return stat(path, options);
    } catch (error) {
      if (options.throwIfNoEntry === false && error.code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  };

module.exports = {
  ...fs,
  statSync: withThrowIfNoEntry(fs.statSync),
  lstatSync: withThrowIfNoEntry(fs.lstatSync),
};
