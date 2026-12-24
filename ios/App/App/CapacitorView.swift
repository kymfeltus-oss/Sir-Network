import SwiftUI
import WebKit
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        SirViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// Capacitor's own screen, plus: links to the site open their page, swiping goes back, and a page load that was only
/// cancelled does not show the offline page.
class SirViewController: CAPBridgeViewController {
    private var navigationFilter: NavigationFilter?

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let webView = webView else { return }
        webView.allowsBackForwardNavigationGestures = true
        let filter = NavigationFilter(next: webView.navigationDelegate)
        navigationFilter = filter
        webView.navigationDelegate = filter
        NotificationCenter.default.addObserver(self, selector: #selector(openLink(_:)), name: .capacitorSceneOpenUniversalLink, object: nil)
    }

    @objc private func openLink(_ notification: Notification) {
        guard let url = notification.userInfo?["url"] as? URL,
              url.scheme == "https",
              url.host == bridge?.config.serverURL.host else { return }
        webView?.load(URLRequest(url: url))
    }
}

/// Hands every navigation event to Capacitor, except failures that only mean another page took over.
private class NavigationFilter: NSObject {
    private weak var next: WKNavigationDelegate?

    init(next: WKNavigationDelegate?) {
        self.next = next
        super.init()
    }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || (next?.responds(to: selector) ?? false)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        next
    }

    fileprivate func isOnlyCancelled(_ error: Error) -> Bool {
        let error = error as NSError
        return (error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled)
            || (error.domain == "WebKitErrorDomain" && error.code == 102) // Frame load interrupted.
    }
}

extension NavigationFilter: WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if !isOnlyCancelled(error) { next?.webView?(webView, didFail: navigation, withError: error) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !isOnlyCancelled(error) { next?.webView?(webView, didFailProvisionalNavigation: navigation, withError: error) }
    }
}
