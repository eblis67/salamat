package app.salamat.android;

import android.print.PrintManager;
import android.content.Context;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.Executor;

/** Small app-embedded plugin: system print (for the doctor report PDF)
 *  and biometric unlock for the app lock. Everything stays on-device. */
@CapacitorPlugin(name = "SalamatNative")
public class SalamatNativePlugin extends Plugin {

    @PluginMethod
    public void print(PluginCall call) {
        FragmentActivity activity = getActivity();
        activity.runOnUiThread(() -> {
            try {
                PrintManager pm = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
                String job = "Salamat-Report";
                pm.print(job, getBridge().getWebView().createPrintDocumentAdapter(job), null);
                call.resolve();
            } catch (Exception e) {
                call.reject("print failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void biometricAvailable(PluginCall call) {
        BiometricManager bm = BiometricManager.from(getContext());
        int status = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        JSObject ret = new JSObject();
        ret.put("available", status == BiometricManager.BIOMETRIC_SUCCESS);
        call.resolve(ret);
    }

    @PluginMethod
    public void biometricAuthenticate(PluginCall call) {
        final String reason = call.getString("reason", "Salamat");
        final FragmentActivity activity = getActivity();
        final Executor executor = ContextCompat.getMainExecutor(getContext());
        activity.runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt(activity, executor, new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    JSObject ret = new JSObject();
                    ret.put("authenticated", true);
                    call.resolve(ret);
                }

                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    JSObject ret = new JSObject();
                    ret.put("authenticated", false);
                    call.resolve(ret);
                }

                @Override
                public void onAuthenticationFailed() {
                    // single failed attempt; prompt stays open
                }
            });
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("سلامت من")
                    .setSubtitle(reason)
                    .setNegativeButtonText("استفاده از رمز")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .build();
            prompt.authenticate(info);
        });
    }
}
