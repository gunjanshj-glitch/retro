// Lets Metro read the shared TypeScript packages that live outside this folder.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const root = path.resolve(__dirname, "..");
const config = getDefaultConfig(__dirname);

config.watchFolders = [path.join(root, "packages"), path.join(root, "content")];
// The shared packages have no node_modules of their own (and the website's is not there on a build server): their
// imports (zod, ...) resolve from this app's, so the release bundle does not depend on the website being installed.
config.resolver.nodeModulesPaths = [path.join(__dirname, "node_modules")];
config.resolver.extraNodeModules = {
  "@retro/core": path.join(root, "packages/core"),
  "@retro/api-client": path.join(root, "packages/api-client"),
  "@retro/chat-flow": path.join(root, "packages/chat-flow"),
};

module.exports = config;
