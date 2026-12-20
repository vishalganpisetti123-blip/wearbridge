import ExpoModulesCore
import HealthKit

struct WatchHealthSample: Record {
  @Field var id: Int = 0
  @Field var kind: String = ""
  @Field var start: Double = 0
  @Field var end: Double = 0
  @Field var value: Double = 0
}

final class HealthExport {
  private let store = HKHealthStore()
  private let heartRate = HKQuantityType(.heartRate)
  private let steps = HKQuantityType(.stepCount)

  func requestWriteAccess(_ promise: Promise) {
    guard HKHealthStore.isHealthDataAvailable() else {
      promise.reject("HEALTH_UNAVAILABLE", "Apple Health is unavailable on this device.")
      return
    }
    store.requestAuthorization(toShare: [heartRate, steps], read: []) { [self] _, error in
      if let error {
        promise.reject("HEALTH_AUTHORIZATION", error.localizedDescription)
        return
      }
      promise.resolve([
        "hr": store.authorizationStatus(for: heartRate) == .sharingAuthorized,
        "steps": store.authorizationStatus(for: steps) == .sharingAuthorized,
      ])
    }
  }

  func write(watchID: String, records: [WatchHealthSample], promise: Promise) {
    guard HKHealthStore.isHealthDataAvailable(), !watchID.isEmpty, watchID.count <= 128, records.count <= 50 else {
      promise.reject("HEALTH_EXPORT", "The readings could not be prepared for Apple Health.")
      return
    }
    let canWriteHeartRate = store.authorizationStatus(for: heartRate) == .sharingAuthorized
    let canWriteSteps = store.authorizationStatus(for: steps) == .sharingAuthorized
    let samples: [HKQuantitySample] = records.compactMap { reading in
      guard reading.id > 0, reading.start.isFinite, reading.end.isFinite, reading.value.isFinite,
        reading.start > 0, reading.end >= reading.start
      else { return nil }
      let type: HKQuantityType
      let unit: HKUnit
      switch reading.kind {
      case "hr" where canWriteHeartRate && (20...300).contains(reading.value) && reading.start == reading.end:
        type = heartRate
        unit = HKUnit.count().unitDivided(by: .minute())
      case "steps" where canWriteSteps && (1...1_000_000).contains(reading.value) && reading.start < reading.end:
        type = steps
        unit = .count()
      default:
        return nil
      }
      let start = Date(timeIntervalSince1970: reading.start / 1000)
      let end = Date(timeIntervalSince1970: reading.end / 1000)
      guard end <= Date() else { return nil }
      return HKQuantitySample(
        type: type,
        quantity: HKQuantity(unit: unit, doubleValue: reading.value),
        start: start,
        end: end,
        metadata: [
          HKMetadataKeySyncIdentifier: "wearbridge:\(watchID):\(reading.kind):\(reading.id)",
          HKMetadataKeySyncVersion: 1,
        ]
      )
    }
    guard !samples.isEmpty else {
      promise.resolve(0)
      return
    }
    store.save(samples) { success, error in
      if success { promise.resolve(samples.count) }
      else { promise.reject("HEALTH_WRITE", error?.localizedDescription ?? "Apple Health could not save the readings.") }
    }
  }
}
