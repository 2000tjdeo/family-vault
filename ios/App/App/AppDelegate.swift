import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

// MARK: - 가족 금고 전용 네이티브 기능
// 웹 화면(app.js)이 Capacitor.nativePromise('VaultNative', ...)로 부른다. 외부 플러그인 없이 iOS 기본 기능만 쓴다.
// 이 파일에 함께 둔 이유: Xcode 프로젝트에 새 파일을 등록하지 않아도 빌드에 포함된다.

import LocalAuthentication
import Security

class VaultViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(VaultNativePlugin())
        #if DEBUG
        // 개발용: `simctl launch <기기> app.familyvault.ios -selftest <base64로 감싼 자바스크립트>`로 넘긴 스크립트를 화면에서 실행해
        // 시뮬레이터에서 손으로 누르지 않고도 흐름을 점검한다. 출시(Release) 빌드에는 들어가지 않는다.
        if let b64 = UserDefaults.standard.string(forKey: "selftest"), let data = Data(base64Encoded: b64),
           let js = String(data: data, encoding: .utf8) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.webView?.evaluateJavaScript(js) }
        }
        #endif
    }
}

@objc(VaultNativePlugin)
public class VaultNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "VaultNativePlugin"
    public let jsName = "VaultNative"
    public let pluginMethods: [CAPPluginMethod] = [
        "fileGet", "fileSet", "fileRemove", "secretGet", "secretSet",
        "bioAvailable", "bioSet", "bioGet", "bioClear", "share", "shareText", "clipGet", "clipSet", "urlTake"
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    private let service = "app.familyvault.ios"

    // 앱이 familyvault:// 링크로 열렸을 때 SceneDelegate가 여기에 적어 두고, 웹 화면이 한 번 가져간다.
    static var pendingURL: String?
    @objc func urlTake(_ call: CAPPluginCall) {
        call.resolve(["value": VaultNativePlugin.pendingURL ?? ""])
        VaultNativePlugin.pendingURL = nil
    }
    // 가족에게 보낼 글(잠긴 링크 포함)을 공유 시트로 넘긴다. 메신저는 사용자가 고른다.
    @objc func shareText(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else { call.reject("no text"); return }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController else { call.reject("no view"); return }
            let sheet = UIActivityViewController(activityItems: [text], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = host.view
            host.present(sheet, animated: true) { call.resolve() }
        }
    }

    // 잠긴 금고 파일. 폰이 잠겨 있는 동안에는 iOS가 파일 자체도 읽지 못하게 한다 (completeFileProtection).
    private func fileURL(_ call: CAPPluginCall) -> URL? {
        guard let key = call.getString("key"), ["blob", "quick"].contains(key) else {
            call.reject("unknown key"); return nil
        }
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("vault-\(key).json")
    }
    @objc func fileGet(_ call: CAPPluginCall) {
        guard let url = fileURL(call) else { return }
        call.resolve(["value": (try? String(contentsOf: url, encoding: .utf8)) ?? ""])
    }
    @objc func fileSet(_ call: CAPPluginCall) {
        guard let url = fileURL(call), let value = call.getString("value") else { return }
        do {
            try Data(value.utf8).write(to: url, options: [.atomic, .completeFileProtection])
            call.resolve()
        } catch { call.reject("저장하지 못했습니다: \(error.localizedDescription)") }
    }
    @objc func fileRemove(_ call: CAPPluginCall) {
        guard let url = fileURL(call) else { return }
        try? FileManager.default.removeItem(at: url)
        call.resolve()
    }

    // 키체인. "devkey"는 간편 암호 포장을 이 폰에 묶는 열쇠, "bio"는 Face ID로만 꺼낼 수 있는 열쇠.
    private func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }
    private func read(_ account: String, context: LAContext? = nil) -> (String?, OSStatus) {
        var q = query(account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        if let context = context { q[kSecUseAuthenticationContext as String] = context }
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        guard status == errSecSuccess, let data = out as? Data else { return (nil, status) }
        return (String(data: data, encoding: .utf8), status)
    }
    private func write(_ account: String, _ value: String, extra: [String: Any]) -> OSStatus {
        SecItemDelete(query(account) as CFDictionary)
        var q = query(account)
        q[kSecValueData as String] = Data(value.utf8)
        extra.forEach { q[$0.key] = $0.value }
        return SecItemAdd(q as CFDictionary, nil)
    }
    @objc func secretGet(_ call: CAPPluginCall) {
        call.resolve(["value": read("devkey").0 ?? ""])
    }
    @objc func secretSet(_ call: CAPPluginCall) {
        guard let value = call.getString("value") else { call.reject("no value"); return }
        let status = write("devkey", value, extra: [kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly])
        status == errSecSuccess ? call.resolve() : call.reject("keychain \(status)")
    }

    @objc func bioAvailable(_ call: CAPPluginCall) {
        call.resolve(["value": LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)])
    }
    // 생체 인증을 통과해야만 iOS가 값을 내준다. 얼굴·지문을 새로 등록해도 유지된다(.biometryAny).
    @objc func bioSet(_ call: CAPPluginCall) {
        guard let value = call.getString("value"),
              let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryAny, nil)
        else { call.reject("이 기기에서는 생체 인증을 쓸 수 없습니다"); return }
        let status = write("bio", value, extra: [kSecAttrAccessControl as String: access])
        status == errSecSuccess ? call.resolve() : call.reject("keychain \(status)")
    }
    @objc func bioGet(_ call: CAPPluginCall) {
        let context = LAContext()
        context.localizedReason = "금고를 엽니다"
        DispatchQueue.global(qos: .userInitiated).async { // 인증 창이 뜨는 동안 기다리므로 화면 스레드 밖에서 부른다
            let (value, status) = self.read("bio", context: context)
            if let value = value { call.resolve(["value": value]) } else { call.reject("biometric \(status)") }
        }
    }
    @objc func bioClear(_ call: CAPPluginCall) {
        SecItemDelete(query("bio") as CFDictionary)
        call.resolve()
    }

    // 클립보드. 웹뷰 안에서는 브라우저의 붙여넣기 기능이 막혀 있어 iOS 기능을 직접 쓴다.
    // 읽을 때 iOS가 "붙여넣기 허용" 창을 띄운다. 쓸 때는 다른 기기로 넘어가지 않게 하고(localOnly) 정한 시간 뒤 스스로 지워지게 한다.
    @objc func clipGet(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["value": UIPasteboard.general.string ?? ""]) }
    }
    @objc func clipSet(_ call: CAPPluginCall) {
        let value = call.getString("value") ?? ""
        let seconds = call.getDouble("seconds") ?? 30
        DispatchQueue.main.async {
            UIPasteboard.general.setItems([["public.utf8-plain-text": value]],
                                          options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(seconds)])
            call.resolve()
        }
    }

    // 백업·꾸러미 파일을 공유 시트로 내보낸다 (파일에 저장, AirDrop 등).
    @objc func share(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), let text = call.getString("text") else { call.reject("no file"); return }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent((name as NSString).lastPathComponent)
        do { try Data(text.utf8).write(to: url, options: [.atomic, .completeFileProtection]) } catch {
            call.reject("파일을 만들지 못했습니다"); return
        }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController else { call.reject("no view"); return }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = host.view
            sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: url) }
            host.present(sheet, animated: true) { call.resolve() }
        }
    }
}
