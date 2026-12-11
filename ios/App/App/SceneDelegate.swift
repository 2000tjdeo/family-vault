import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        VaultNativePlugin.pendingURL = connectionOptions.urlContexts.first?.url.absoluteString // 링크로 처음 켜진 경우
        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = VaultViewController() // 금고 전용 네이티브 기능을 등록하는 화면 (AppDelegate.swift)
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        VaultNativePlugin.pendingURL = URLContexts.first?.url.absoluteString // 켜져 있는 동안 링크로 불린 경우
        (window?.rootViewController as? CAPBridgeViewController)?.bridge?.triggerWindowJSEvent(eventName: "fvurl")
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
