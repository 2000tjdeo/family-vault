package app.familyvault.app;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * 웹 화면(app.js)이 Capacitor.nativePromise('VaultNative', ...)로 부르는 기능. iOS의 AppDelegate.swift와 같은 일을 한다.
 * 외부 플러그인 없이 안드로이드 기본 기능만 쓴다: 앱 전용 파일, 안드로이드 키스토어, 생체 인증 창, 공유 창, 클립보드.
 */
@CapacitorPlugin(name = "VaultNative")
public class VaultNativePlugin extends Plugin {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String AES_GCM = "AES/GCM/NoPadding";
    private final Handler main = new Handler(Looper.getMainLooper());

    // 앱이 familyvault:// 링크로 열렸을 때 MainActivity가 여기에 적어 두고, 웹 화면이 한 번 가져간다.
    static volatile String pendingUrl;
    @PluginMethod
    public void urlTake(PluginCall call) {
        String u = pendingUrl;
        pendingUrl = null;
        call.resolve(value(u == null ? "" : u));
    }
    // 가족에게 보낼 글(잠긴 링크 포함)을 공유 창으로 넘긴다. 메신저는 사용자가 고른다.
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text");
        if (text == null) { call.reject("no text"); return; }
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
        getActivity().startActivity(Intent.createChooser(send, "가족에게 보내기"));
        call.resolve();
    }

    // ── 잠긴 금고 파일 (앱 전용 저장소. 다른 앱은 읽을 수 없다) ──────────────
    private File file(PluginCall call) {
        String key = call.getString("key", "");
        if (!"blob".equals(key) && !"quick".equals(key)) { call.reject("unknown key"); return null; }
        return new File(getContext().getFilesDir(), "vault-" + key + ".json");
    }
    private static JSObject value(Object v) { JSObject r = new JSObject(); r.put("value", v); return r; }

    @PluginMethod
    public void fileGet(PluginCall call) {
        File f = file(call);
        if (f == null) return;
        try {
            call.resolve(value(f.exists() ? new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8) : ""));
        } catch (Exception e) { call.reject("읽지 못했습니다", e); }
    }
    @PluginMethod
    public void fileSet(PluginCall call) {
        File f = file(call);
        String v = call.getString("value");
        if (f == null) return;
        if (v == null) { call.reject("no value"); return; }
        File tmp = new File(f.getPath() + ".tmp"); // 쓰다가 꺼져도 원본이 깨지지 않게 임시 파일에 쓰고 바꿔치기한다
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(v.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } catch (Exception e) { call.reject("저장하지 못했습니다", e); return; }
        if (tmp.renameTo(f)) call.resolve(); else call.reject("저장하지 못했습니다");
    }
    @PluginMethod
    public void fileRemove(PluginCall call) {
        File f = file(call);
        if (f == null) return;
        f.delete();
        call.resolve();
    }

    // ── 키스토어. 열쇠는 기기 보안 칩 안에 있고 밖으로 꺼낼 수 없다. 값은 그 열쇠로 잠가 환경설정에 둔다. ──
    private SharedPreferences prefs() { return getContext().getSharedPreferences("vault-secrets", Context.MODE_PRIVATE); }
    private SecretKey key(String alias, boolean needsBiometric) throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(alias)) return (SecretKey) ks.getKey(alias, null);
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256);
        // 생체 열쇠: 쓸 때마다 생체 인증이 필요하다. 지문·얼굴을 새로 등록해도 유지한다(숫자 암호를 잊었을 때의 유일한 길이므로).
        if (needsBiometric) spec.setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(false);
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        gen.init(spec.build());
        return gen.generateKey();
    }
    private void forget(String alias) throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(alias)) ks.deleteEntry(alias);
        prefs().edit().remove(alias).apply();
    }
    private void store(String name, Cipher encrypt, String plain) throws Exception {
        byte[] ct = encrypt.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        prefs().edit().putString(name, Base64.encodeToString(encrypt.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP)).commit();
    }
    private String[] stored(String name) { String s = prefs().getString(name, null); return s == null ? null : s.split(":"); }
    private Cipher decryptor(String alias, String[] parts, boolean needsBiometric) throws Exception {
        Cipher c = Cipher.getInstance(AES_GCM);
        c.init(Cipher.DECRYPT_MODE, key(alias, needsBiometric), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return c;
    }
    private static String open(Cipher c, String[] parts) throws Exception {
        return new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    // 간편 암호 포장을 이 기기에 묶는 열쇠
    @PluginMethod
    public void secretGet(PluginCall call) {
        try {
            String[] parts = stored("dev");
            call.resolve(value(parts == null ? "" : open(decryptor("dev", parts, false), parts)));
        } catch (Exception e) { call.reject("keystore", e); }
    }
    @PluginMethod
    public void secretSet(PluginCall call) {
        try {
            Cipher c = Cipher.getInstance(AES_GCM);
            c.init(Cipher.ENCRYPT_MODE, key("dev", false));
            store("dev", c, call.getString("value", ""));
            call.resolve();
        } catch (Exception e) { call.reject("keystore", e); }
    }

    // ── 생체 인증 ───────────────────────────────────────────────────
    private interface WithCipher { void run(Cipher c) throws Exception; }
    private void prompt(PluginCall call, String subtitle, Cipher cipher, WithCipher then) {
        main.post(() -> {
            BiometricPrompt p = new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                    try { then.run(result.getCryptoObject().getCipher()); } catch (Exception e) { call.reject("biometric", e); }
                }
                @Override public void onAuthenticationError(int code, @NonNull CharSequence message) { call.reject(message.toString()); }
            });
            p.authenticate(new BiometricPrompt.PromptInfo.Builder().setTitle("가족 금고").setSubtitle(subtitle).setNegativeButtonText("취소")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG).build(), new BiometricPrompt.CryptoObject(cipher));
        });
    }
    @PluginMethod
    public void bioAvailable(PluginCall call) {
        call.resolve(value(BiometricManager.from(getContext()).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS));
    }
    @PluginMethod
    public void bioSet(PluginCall call) {
        try {
            forget("bio"); // 다시 켤 때는 새 열쇠로 시작한다
            Cipher c = Cipher.getInstance(AES_GCM);
            c.init(Cipher.ENCRYPT_MODE, key("bio", true));
            String value = call.getString("value", "");
            prompt(call, "지문·얼굴로 금고 열기를 켭니다", c, (cipher) -> { store("bio", cipher, value); call.resolve(); });
        } catch (Exception e) { call.reject("이 기기에서는 생체 인증을 쓸 수 없습니다", e); }
    }
    @PluginMethod
    public void bioGet(PluginCall call) {
        try {
            String[] parts = stored("bio");
            if (parts == null) { call.reject("no biometric key"); return; }
            prompt(call, "금고를 엽니다", decryptor("bio", parts, true), (cipher) -> call.resolve(value(open(cipher, parts))));
        } catch (Exception e) { call.reject("biometric", e); }
    }
    @PluginMethod
    public void bioClear(PluginCall call) {
        try { forget("bio"); call.resolve(); } catch (Exception e) { call.reject("keystore", e); }
    }

    // ── 백업·꾸러미 파일을 공유 창으로 내보낸다 ─────────────────────────────
    @PluginMethod
    public void share(PluginCall call) {
        String name = call.getString("name"), text = call.getString("text");
        if (name == null || text == null) { call.reject("no file"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "share");
            dir.mkdirs();
            File f = new File(dir, new File(name).getName());
            try (FileOutputStream out = new FileOutputStream(f)) { out.write(text.getBytes(StandardCharsets.UTF_8)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND).setType("application/json").putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, name));
            call.resolve();
        } catch (Exception e) { call.reject("내보내지 못했습니다", e); }
    }

    // ── 클립보드. 복사한 비밀번호는 정한 시간 뒤 지우고, 화면 미리보기에 내용이 보이지 않게 표시한다. ──────
    @PluginMethod
    public void clipGet(PluginCall call) {
        main.post(() -> {
            ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = cm.getPrimaryClip();
            call.resolve(value(clip == null || clip.getItemCount() == 0 ? "" : String.valueOf(clip.getItemAt(0).coerceToText(getContext()))));
        });
    }
    @PluginMethod
    public void clipSet(PluginCall call) {
        String v = call.getString("value", "");
        double seconds = call.getDouble("seconds", 30.0);
        main.post(() -> {
            ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = ClipData.newPlainText("가족 금고", v);
            if (Build.VERSION.SDK_INT >= 33) {
                PersistableBundle extras = new PersistableBundle();
                extras.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
                clip.getDescription().setExtras(extras);
            }
            cm.setPrimaryClip(clip);
            main.postDelayed(() -> { // 그사이 다른 것을 복사했으면 건드리지 않는다
                ClipData now = cm.getPrimaryClip();
                boolean ours = now != null && now.getItemCount() > 0 && v.contentEquals(String.valueOf(now.getItemAt(0).coerceToText(getContext())));
                if (!ours) return;
                if (Build.VERSION.SDK_INT >= 28) cm.clearPrimaryClip(); else cm.setPrimaryClip(ClipData.newPlainText("", ""));
            }, (long) (seconds * 1000));
            call.resolve();
        });
    }
}
