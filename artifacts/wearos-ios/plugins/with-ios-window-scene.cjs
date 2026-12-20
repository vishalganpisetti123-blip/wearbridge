const { withAppDelegate, withInfoPlist } = require("expo/config-plugins");

const windowStartup = /^#if os\(iOS\) \|\| os\(tvOS\)\r?\n[ \t]*window = UIWindow\(frame: UIScreen\.main\.bounds\)\r?\n[ \t]*factory\.startReactNative\([\s\S]*?launchOptions: launchOptions\)\r?\n#endif$/m;
const windowProperty = /^  var window: UIWindow\?$/m;

const sceneDelegate = /* swift */ `
@objc(WearBridgeSceneDelegate)
final class WearBridgeSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  private var appDelegate: AppDelegate? {
    UIApplication.shared.delegate as? AppDelegate
  }

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene,
          let appDelegate,
          let factory = appDelegate.reactNativeFactory else { return }

    let window = UIWindow(windowScene: scene)
    self.window = window
    appDelegate.window = window

    var launchOptions = appDelegate.reactLaunchOptions ?? [:]
    if let context = options.urlContexts.first {
      launchOptions[.url] = context.url
    } else if let url = options.userActivities.first(where: {
      $0.activityType == NSUserActivityTypeBrowsingWeb
    })?.webpageURL {
      launchOptions[.url] = url
    }
    sceneOpen(options.urlContexts)
    options.userActivities.forEach(deliver)
    factory.startReactNative(withModuleName: "main", in: window, launchOptions: launchOptions)
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    sceneOpen(contexts)
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    deliver(userActivity)
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    appDelegate?.applicationDidBecomeActive(UIApplication.shared)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    appDelegate?.applicationWillResignActive(UIApplication.shared)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    appDelegate?.applicationWillEnterForeground(UIApplication.shared)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    appDelegate?.applicationDidEnterBackground(UIApplication.shared)
  }

  private func sceneOpen(_ contexts: Set<UIOpenURLContext>) {
    for context in contexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
      if let source = context.options.sourceApplication { options[.sourceApplication] = source }
      if let annotation = context.options.annotation { options[.annotation] = annotation }
      _ = appDelegate?.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  private func deliver(_ activity: NSUserActivity) {
    _ = appDelegate?.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
  }
}
`;

module.exports = function withIOSWindowScene(config) {
  config = withAppDelegate(config, (project) => {
    const { contents } = project.modResults;
    if (contents.includes("final class WearBridgeSceneDelegate")) return project;
    if (!windowProperty.test(contents) || !windowStartup.test(contents)) {
      throw new Error("WearBridge scene setup could not find the Expo SDK 54 Swift app delegate template");
    }
    project.modResults.contents = contents
      .replace(windowProperty, "$&\n  var reactLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?")
      .replace(windowStartup, "    reactLaunchOptions = launchOptions") + sceneDelegate;
    return project;
  });
  return withInfoPlist(config, (project) => {
    project.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [{
          UISceneConfigurationName: "WearBridge",
          UISceneClassName: "UIWindowScene",
          UISceneDelegateClassName: "WearBridgeSceneDelegate",
        }],
      },
    };
    return project;
  });
};
