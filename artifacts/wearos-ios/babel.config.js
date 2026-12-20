module.exports = function (api) {
  api.cache(true);
  // Resolve the preset through Expo so pnpm's isolated dependency layout also works in Xcode.
  const preset = require.resolve("babel-preset-expo", {
    paths: [require.resolve("expo/package.json")],
  });
  return {
    presets: [[preset, { unstable_transformImportMeta: true }]],
  };
};
