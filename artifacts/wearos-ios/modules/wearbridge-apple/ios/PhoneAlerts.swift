import ExpoModulesCore
import UserNotifications

final class PhoneAlerts: NSObject, UNUserNotificationCenterDelegate {
  private static let identifier = "wearbridge.find-iphone"

  func send(_ promise: Promise) {
    let center = UNUserNotificationCenter.current()
    if center.delegate == nil { center.delegate = self }
    center.getNotificationSettings { settings in
      guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
        promise.resolve(false)
        return
      }
      let content = UNMutableNotificationContent()
      content.title = "WearBridge"
      content.body = "Your watch requested an iPhone alert."
      content.sound = .default
      center.add(UNNotificationRequest(identifier: Self.identifier, content: content, trigger: nil)) { error in
        promise.resolve(error == nil)
      }
    }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler(notification.request.identifier == Self.identifier ? [.banner, .sound] : [])
  }
}
