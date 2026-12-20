const { withAndroidStyles } = require("expo/config-plugins");

module.exports = function withCompatibleAndroidSplash(config) {
  return withAndroidStyles(config, (configWithStyles) => {
    const splash = configWithStyles.modResults.resources.style?.find(
      (style) => style.$.name === "Theme.App.SplashScreen",
    );
    // Expo adds this optional API 33 override to the unqualified theme.
    if (splash?.item) {
      splash.item = splash.item.filter(
        (item) => item.$.name !== "android:windowSplashScreenBehavior",
      );
    }
    return configWithStyles;
  });
};
