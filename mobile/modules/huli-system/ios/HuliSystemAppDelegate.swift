// Opens what the user picked in Spotlight (an indexed session) or continued from another device or
// a Siri suggestion (the open session's activity): the scene delegate forwards both here, and the
// session's link waits for JavaScript like an intent's (PendingLink).

import CoreSpotlight
import ExpoModulesCore
import UIKit

public class HuliSystemAppDelegate: ExpoAppDelegateSubscriber {
  // Keeps the JS loop and relay socket alive briefly across short app switches so the phone
  // answers the host's keepalive instead of suspending immediately on background entry.
  private static let maxBackgroundGrace: TimeInterval = 22
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid
  private var backgroundTimer: DispatchWorkItem?
  private var observers: [NSObjectProtocol] = []

  public required init() {
    super.init()
    let center = NotificationCenter.default
    observers = [
      center.addObserver(
        forName: UIApplication.didEnterBackgroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.beginBackgroundGrace()
      },
      center.addObserver(
        forName: UIApplication.willEnterForegroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.endBackgroundGrace()
      },
    ]
  }

  deinit {
    let center = NotificationCenter.default
    for observer in observers {
      center.removeObserver(observer)
    }
    backgroundTimer?.cancel()
  }

  private func beginBackgroundGrace() {
    guard backgroundTask == .invalid else { return }
    let id = UIApplication.shared.beginBackgroundTask(withName: "huli.background") { [weak self] in
      if Thread.isMainThread {
        self?.endBackgroundGrace()
      } else {
        DispatchQueue.main.async {
          self?.endBackgroundGrace()
        }
      }
    }
    guard id != .invalid else { return }
    backgroundTask = id
    let work = DispatchWorkItem { [weak self] in
      self?.endBackgroundGrace()
    }
    backgroundTimer = work
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.maxBackgroundGrace, execute: work)
  }

  private func endBackgroundGrace() {
    backgroundTimer?.cancel()
    backgroundTimer = nil
    guard backgroundTask != .invalid else { return }
    let id = backgroundTask
    backgroundTask = .invalid
    UIApplication.shared.endBackgroundTask(id)
  }

  public func application(
    _ application: UIApplication,
    continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
  ) -> Bool {
    guard let url = HuliSystemAppDelegate.link(for: userActivity) else { return false }
    PendingLink.put(url)
    restorationHandler(nil)
    return true
  }

  static func link(for activity: NSUserActivity) -> URL? {
    if activity.activityType == CSSearchableItemActionType {
      guard let identifier = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String
      else { return nil }
      return SessionIndex.link(identifier)
    }
    if activity.activityType == SessionActivity.type,
      let text = activity.userInfo?["url"] as? String,
      let url = URL(string: text),
      url.scheme == "huli"
    {
      return url
    }
    return nil
  }
}
