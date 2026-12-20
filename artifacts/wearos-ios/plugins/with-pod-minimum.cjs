const { withPodfile } = require("expo/config-plugins");

// Xcode checks every resource bundle independently of the app deployment target.
const minimum = `    # WearBridge minimum deployment version for generated pod targets.
    minimum = Gem::Version.new(podfile_properties['ios.deploymentTarget'] || '15.1')
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |configuration|
        settings = configuration.build_settings
        version = settings['IPHONEOS_DEPLOYMENT_TARGET']
        if version && Gem::Version.correct?(version) && Gem::Version.new(version) < minimum
          settings['IPHONEOS_DEPLOYMENT_TARGET'] = minimum.to_s
        end
      end
    end`;

function applyMinimum(source) {
  if (source.includes(minimum)) return source;
  const hook = /post_install do \|installer\|[\s\S]*?react_native_post_install\([\s\S]*?\n    \)/;
  if (!hook.test(source)) throw new Error("Could not find Expo's CocoaPods post_install hook");
  return source.replace(hook, match => match + "\n" + minimum);
}

module.exports = config => withPodfile(config, mod => {
  mod.modResults.contents = applyMinimum(mod.modResults.contents);
  return mod;
});
module.exports.applyMinimum = applyMinimum;
