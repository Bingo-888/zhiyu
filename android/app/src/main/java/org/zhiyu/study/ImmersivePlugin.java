package org.zhiyu.study;

import android.app.Activity;
import android.view.Window;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Immersive")
public class ImmersivePlugin extends Plugin {
    private static boolean enabled = false;

    @PluginMethod
    public void enter(PluginCall call) {
        set(true);
        call.resolve();
    }

    @PluginMethod
    public void exit(PluginCall call) {
        set(false);
        call.resolve();
    }

    @Override
    public void handleOnResume() {
        super.handleOnResume();
        if (enabled) apply(getActivity(), true);
    }

    public static void reapply(Activity activity) {
        if (enabled) apply(activity, true);
    }

    private void set(boolean hide) {
        enabled = hide;
        Activity activity = getActivity();
        if (activity != null) activity.runOnUiThread(() -> apply(activity, hide));
    }

    private static void apply(Activity activity, boolean hide) {
        Window window = activity.getWindow();
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (hide) controller.hide(WindowInsetsCompat.Type.systemBars());
        else controller.show(WindowInsetsCompat.Type.systemBars());
    }
}
