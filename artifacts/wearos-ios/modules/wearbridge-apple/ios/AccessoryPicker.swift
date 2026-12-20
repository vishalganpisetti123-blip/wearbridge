import AccessorySetupKit
import CoreBluetooth
import ExpoModulesCore
import UIKit

@available(iOS 18.0, *)
final class AccessoryPicker {
  private let session = ASAccessorySession()
  private let onChange: ([String]) -> Void
  private var activationStarted = false
  private var active = false
  private var invalidated = false
  private var waiting: [((Bool) -> Void)] = []
  private var selection: Promise?
  private var selectedID: String?

  init(onChange: @escaping ([String]) -> Void) {
    self.onChange = onChange
  }

  private var identifiers: [String] {
    session.accessories.compactMap { $0.bluetoothIdentifier?.uuidString }
  }

  func accessories(_ promise: Promise) {
    activate { ready in
      if ready { promise.resolve(self.identifiers) }
      else { promise.reject("SESSION_UNAVAILABLE", "Reopen WearBridge and try again.") }
    }
  }

  func show(serviceUUID: String, savedID: String?, promise: Promise) {
    let declaredServices = Bundle.main.object(forInfoDictionaryKey: "NSAccessorySetupBluetoothServices") as? [String]
    guard declaredServices?.contains(where: { $0.caseInsensitiveCompare(serviceUUID) == .orderedSame }) == true else {
      promise.reject("MISSING_SERVICE", "This build is missing the WearBridge accessory configuration.")
      return
    }
    guard selection == nil else {
      promise.reject("PICKER_BUSY", "Finish the open watch setup first.")
      return
    }
    let migrationID = savedID.flatMap(UUID.init(uuidString:))
    if savedID != nil && migrationID == nil {
      promise.reject("INVALID_ACCESSORY", "This saved watch has an invalid Bluetooth identifier.")
      return
    }
    selection = promise
    selectedID = nil
    activate { [weak self] ready in
      guard let self else { return }
      guard ready else {
        self.finish(error: NSError(domain: "WearBridge", code: 1, userInfo: [
          NSLocalizedDescriptionKey: "Reopen WearBridge and try again.",
        ]))
        return
      }
      if let migrationID, self.identifiers.contains(migrationID.uuidString) {
        self.selectedID = migrationID.uuidString
        self.finish()
        return
      }
      let descriptor = ASDiscoveryDescriptor()
      descriptor.bluetoothServiceUUID = CBUUID(string: serviceUUID)
      descriptor.bluetoothServiceDataBlob = Data([0x57, 0x42])
      descriptor.bluetoothServiceDataMask = Data([0xff, 0xff])
      let icon = UIImage(systemName: "applewatch")?.withTintColor(.systemTeal, renderingMode: .alwaysOriginal)
        ?? UIImage()
      let item: ASPickerDisplayItem
      if let migrationID {
        let migration = ASMigrationDisplayItem(name: "WearBridge Watch", productImage: icon, descriptor: descriptor)
        migration.peripheralIdentifier = migrationID
        item = migration
      } else {
        item = ASPickerDisplayItem(name: "WearBridge Watch", productImage: icon, descriptor: descriptor)
      }
      self.session.showPicker(for: [item]) { [weak self] error in
        if let error { DispatchQueue.main.async { self?.finish(error: error) } }
      }
    }
  }

  private func activate(_ completion: @escaping (Bool) -> Void) {
    if active || invalidated {
      completion(active)
      return
    }
    waiting.append(completion)
    guard !activationStarted else { return }
    activationStarted = true
    session.activate(on: .main) { [weak self] event in
      guard let self else { return }
      switch event.eventType {
      case .activated:
        self.active = true
        self.completeActivation()
      case .invalidated:
        self.active = false
        self.invalidated = true
        self.completeActivation()
      case .accessoryAdded, .migrationComplete:
        if let id = event.accessory?.bluetoothIdentifier {
          self.selectedID = id.uuidString
        }
        self.onChange(self.identifiers)
      case .accessoryRemoved, .accessoryChanged:
        self.onChange(self.identifiers)
      case .pickerDidDismiss:
        self.finish()
      default:
        break
      }
    }
  }

  private func completeActivation() {
    let callbacks = waiting
    waiting.removeAll()
    callbacks.forEach { $0(active) }
  }

  private func finish(error: Error? = nil) {
    let pending = selection
    selection = nil
    if let error {
      pending?.reject("ACCESSORY_SETUP_FAILED", error.localizedDescription)
    } else {
      pending?.resolve(selectedID)
    }
    selectedID = nil
  }
}
