import Foundation
import Capacitor
import LocalAuthentication
import UIKit

/// Native helpers for Salamat: printing the current page and biometric unlock.
/// Mirrors the Android SalamatNativePlugin so the web layer sees one contract:
/// biometricAvailable() -> {available}, biometricAuthenticate({reason}) -> {authenticated}, print() -> prints the web view.
@objc(SalamatNativePlugin)
public class SalamatNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SalamatNativePlugin"
    public let jsName = "SalamatNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "biometricAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "biometricAuthenticate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "print", returnType: CAPPluginReturnPromise)
    ]

    @objc func biometricAvailable(_ call: CAPPluginCall) {
        let ctx = LAContext()
        var err: NSError?
        let ok = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err)
        call.resolve(["available": ok])
    }

    @objc func biometricAuthenticate(_ call: CAPPluginCall) {
        let reason = call.getString("reason") ?? "بازکردن سلامت من"
        let ctx = LAContext()
        ctx.localizedCancelTitle = "لغو"
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, _ in
            if success {
                call.resolve(["authenticated": true])
            } else {
                call.reject("احراز هویت انجام نشد")
            }
        }
    }

    @objc func print(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let webView = self.bridge?.webView else {
                call.reject("نمایشگر وب در دسترس نیست")
                return
            }
            let controller = UIPrintInteractionController.shared
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = "گزارش سلامت من"
            controller.printInfo = info
            controller.printFormatter = webView.viewPrintFormatter()
            controller.present(animated: true) { _, completed, _ in
                if completed {
                    call.resolve()
                } else {
                    call.reject("چاپ انجام نشد")
                }
            }
        }
    }
}

/// Bridge view controller that registers the local SalamatNative plugin.
public class SalamatBridgeViewController: CAPBridgeViewController {
    override public func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(SalamatNativePlugin())
    }
}
