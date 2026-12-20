import ExpoModulesCore
import UIKit
import ContactsUI
import Photos
import UniformTypeIdentifiers
import UserNotifications

public final class WearBridgeAppleModule: Module {
  private var accessoryPicker: AnyObject?
  private lazy var tools = PhoneTools { [weak self] in self?.sendEvent("cameraClosed", [:]) }
  private let health = HealthExport()
  private let phoneAlerts = PhoneAlerts()

  public func definition() -> ModuleDefinition {
    Name("WearBridgeApple")
    Events("accessoriesChanged", "cameraClosed")

    AsyncFunction("chooseNumber") { (promise: Promise) in
      self.tools.choose(promise)
    }.runOnQueue(.main)

    AsyncFunction("openCamera") { (mode: String, promise: Promise) in
      self.tools.open(mode, promise)
    }.runOnQueue(.main)

    AsyncFunction("shutter") { () -> Int in self.tools.shutter() }.runOnQueue(.main)
    AsyncFunction("closeCamera") { () in self.tools.close() }.runOnQueue(.main)

    AsyncFunction("requestHealthWriteAccess") { (promise: Promise) in
      self.health.requestWriteAccess(promise)
    }

    AsyncFunction("writeHealthSamples") { (watchID: String, records: [WatchHealthSample], promise: Promise) in
      self.health.write(watchID: watchID, records: records, promise: promise)
    }

    AsyncFunction("requestPhoneAlerts") { (promise: Promise) in
      UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, error in
        if let error { promise.reject("PHONE_ALERT_AUTHORIZATION", error.localizedDescription) }
        else { promise.resolve(granted) }
      }
    }

    AsyncFunction("sendPhoneAlert") { (promise: Promise) in
      self.phoneAlerts.send(promise)
    }.runOnQueue(.main)

    AsyncFunction("scheduleTestAlert") { (promise: Promise) in
      let content = UNMutableNotificationContent()
      content.title = "WearBridge test"
      content.body = "Check the watch for a new iPhone alert."
      content.sound = .default
      let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 12, repeats: false)
      let request = UNNotificationRequest(identifier: "wearbridge.test", content: content, trigger: trigger)
      UNUserNotificationCenter.current().add(request) { error in
        if let error { promise.reject("TEST_ALERT", error.localizedDescription) }
        else { promise.resolve(nil) }
      }
    }

    AsyncFunction("accessories") { (promise: Promise) in
      guard #available(iOS 18.0, *) else {
        promise.resolve([])
        return
      }
      self.picker().accessories(promise)
    }.runOnQueue(.main)

    AsyncFunction("pickAccessory") { (serviceUUID: String, savedID: String?, promise: Promise) in
      guard #available(iOS 18.0, *) else {
        promise.reject("UNSUPPORTED", "System watch setup requires iOS 18 or later.")
        return
      }
      self.picker().show(serviceUUID: serviceUUID, savedID: savedID, promise: promise)
    }.runOnQueue(.main)
  }

  @available(iOS 18.0, *)
  private func picker() -> AccessoryPicker {
    if let existing = accessoryPicker as? AccessoryPicker { return existing }
    let picker = AccessoryPicker { [weak self] identifiers in
      self?.sendEvent("accessoriesChanged", ["ids": identifiers])
    }
    accessoryPicker = picker
    return picker
  }
}

private final class PhoneTools: NSObject, CNContactPickerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
  private var choice: Promise?
  private var camera: UIImagePickerController?
  private let closed: () -> Void
  private var recording = false
  private var capturing = false
  private var button: UIButton?

  init(closed: @escaping () -> Void) {
    self.closed = closed
    super.init()
  }

  private var host: UIViewController? {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
    guard let root = scene?.windows.first(where: { $0.isKeyWindow })?.rootViewController,
      root.presentedViewController == nil, camera == nil, choice == nil else { return nil }
    return root
  }

  func choose(_ promise: Promise) {
    guard let host else { promise.reject("BUSY", "Return to WearBridge and try again."); return }
    let picker = CNContactPickerViewController()
    picker.delegate = self
    picker.displayedPropertyKeys = [CNContactPhoneNumbersKey]
    picker.predicateForEnablingContact = NSPredicate(format: "phoneNumbers.@count > 0")
    picker.predicateForSelectionOfContact = NSPredicate(value: false)
    picker.predicateForSelectionOfProperty = NSPredicate(format: "key == %@", CNContactPhoneNumbersKey)
    choice = promise
    host.present(picker, animated: true)
  }

  func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
    choice?.resolve(nil)
    choice = nil
  }

  func contactPicker(_ picker: CNContactPickerViewController, didSelect property: CNContactProperty) {
    defer { choice = nil }
    guard let number = property.value as? CNPhoneNumber else { choice?.resolve(nil); return }
    let contact = property.contact
    let name = [contact.givenName, contact.familyName].filter { !$0.isEmpty }.joined(separator: " ")
    choice?.resolve(["name": name.isEmpty ? number.stringValue : name, "number": number.stringValue])
  }

  func open(_ mode: String, _ promise: Promise) {
    guard let host, UIImagePickerController.isSourceTypeAvailable(.camera) else {
      promise.reject("NO_CAMERA", "Open WearBridge on the iPhone to use its camera.")
      return
    }
    let video = mode != "photo"
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.mediaTypes = [video ? UTType.movie.identifier : UTType.image.identifier]
    picker.cameraCaptureMode = video ? .video : .photo
    picker.videoMaximumDuration = mode == "clip" ? 10 : 600
    picker.showsCameraControls = false
    picker.modalPresentationStyle = .fullScreen
    picker.delegate = self
    let overlay = UIView(frame: picker.view.bounds)
    overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    let cancel = UIButton(type: .system)
    let action = UIButton(type: .system)
    for control in [cancel, action] {
      control.configuration = .filled()
      control.translatesAutoresizingMaskIntoConstraints = false
      overlay.addSubview(control)
      control.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
    }
    cancel.setTitle("Close", for: .normal)
    cancel.addTarget(self, action: #selector(close), for: .touchUpInside)
    action.setTitle(video ? "Start video on watch" : "Take photo on watch", for: .normal)
    action.isUserInteractionEnabled = false
    NSLayoutConstraint.activate([
      cancel.leadingAnchor.constraint(equalTo: overlay.leadingAnchor, constant: 22),
      cancel.topAnchor.constraint(equalTo: overlay.safeAreaLayoutGuide.topAnchor, constant: 22),
      action.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
      action.bottomAnchor.constraint(equalTo: overlay.safeAreaLayoutGuide.bottomAnchor, constant: -36),
    ])
    picker.cameraOverlayView = overlay
    camera = picker
    button = action
    host.present(picker, animated: true) { promise.resolve(video ? 2 : 1) }
  }

  func shutter() -> Int {
    guard let camera, camera.view.window != nil, UIApplication.shared.applicationState == .active,
      !capturing else { return 0 }
    if camera.cameraCaptureMode == .photo {
      capturing = true
      camera.takePicture()
      return 1
    }
    if recording {
      capturing = true
      camera.stopVideoCapture()
      return 2
    }
    recording = camera.startVideoCapture()
    button?.setTitle(recording ? "Recording • Stop on watch" : "Camera unavailable", for: .normal)
    return recording ? 3 : 0
  }

  @objc func close() {
    guard let picker = camera else { return }
    picker.delegate = nil
    if recording { picker.stopVideoCapture() }
    camera = nil
    button = nil
    capturing = false
    recording = false
    picker.dismiss(animated: true)
    closed()
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { close() }

  func imagePickerController(_ picker: UIImagePickerController,
    didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
    guard picker === camera else { return }
    recording = false
    capturing = true
    button?.setTitle("Saving to Photos…", for: .normal)
    let photo = info[.originalImage] as? UIImage
    let video = info[.mediaURL] as? URL
    PHPhotoLibrary.requestAuthorization(for: .addOnly) { permission in
      guard permission == .authorized || permission == .limited else {
        DispatchQueue.main.async { self.finish(picker, false) }
        return
      }
      PHPhotoLibrary.shared().performChanges({
        if let photo { PHAssetChangeRequest.creationRequestForAsset(from: photo) }
        else if let video { PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: video) }
      }) { success, _ in
        DispatchQueue.main.async { self.finish(picker, success && (photo != nil || video != nil)) }
      }
    }
  }

  private func finish(_ picker: UIImagePickerController, _ success: Bool) {
    guard camera === picker else { return }
    let result = UIAlertController(title: success ? "Saved to Photos" : "Capture could not be saved",
      message: success ? nil : "Check camera and Photos permissions in Settings.", preferredStyle: .alert)
    result.addAction(UIAlertAction(title: "Done", style: .default))
    let presenter = picker.presentingViewController
    close()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.55) { presenter?.present(result, animated: true) }
  }
}
