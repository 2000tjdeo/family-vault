package app.familyvault.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VaultNativePlugin.class); // 금고 전용 네이티브 기능. super.onCreate보다 먼저 등록해야 한다.
        keepLink(getIntent());
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        keepLink(intent);
        if (bridge != null) bridge.triggerWindowJSEvent("fvurl"); // 켜져 있는 화면에 "링크가 왔다"고 알린다
    }

    // 가족이 보낸 familyvault:// 링크로 열렸으면 주소를 적어 둔다. 웹 화면이 돌아올 때 가져간다.
    private void keepLink(Intent intent) {
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            VaultNativePlugin.pendingUrl = intent.getDataString();
        }
    }
}
