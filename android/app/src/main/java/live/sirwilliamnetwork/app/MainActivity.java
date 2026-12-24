package live.sirwilliamnetwork.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final String SITE_HOST = "www.sirwilliamnetwork.live";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(KeepAwakePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    // Back goes to the previous page, and leaves the app only from the first one.
                    WebView webView = bridge == null ? null : bridge.getWebView();
                    if (webView != null && webView.canGoBack()) webView.goBack();
                    else moveTaskToBack(true);
                }
            }
        );
    }

    /** Also called with the intent that started the app. A link to the site opens its page instead of the home page. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (bridge == null || intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri link = intent.getData();
        if (link != null && "https".equals(link.getScheme()) && SITE_HOST.equals(link.getHost())) {
            bridge.getWebView().loadUrl(link.toString());
        }
    }
}
