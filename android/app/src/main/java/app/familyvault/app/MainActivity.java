package app.familyvault.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VaultNativePlugin.class); // 금고 전용 네이티브 기능. super.onCreate보다 먼저 등록해야 한다.
        super.onCreate(savedInstanceState);
    }
}
