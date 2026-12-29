package org.feigram.android;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.ServiceConnection;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.view.Menu;
import android.view.MenuItem;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;

import java.io.File;

/**
 * Feigram Android 主入口。
 * 在 Capacitor WebView 启动前拉起 Go 引擎前台服务，并把 WebView 源指向
 * 127.0.0.1 上的本地 Go 网关（共享 React UI + REST + Socket.IO v4）。
 */
public class MainActivity extends BridgeActivity {
    private static final int MENU_PICK_DIR = 1001;
    private FeigramEngineService engineService;
    private boolean bound;
    private String currentAddress = "";

    private final ActivityResultLauncher<Intent> safLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> handleSafResult(result.getResultCode(), result.getData()));

    private final ServiceConnection connection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            engineService = ((FeigramEngineService.LocalBinder) binder).getService();
            bound = true;
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            engineService = null;
            bound = false;
        }
    };

    private final BroadcastReceiver engineReadyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String addr = intent.getStringExtra(FeigramEngineService.EXTRA_ADDRESS);
            if (addr == null || addr.isEmpty()) return;
            if (getBridge() == null || getBridge().getWebView() == null) return;
            if (!addr.equals(currentAddress)) {
                currentAddress = addr;
                getBridge().getWebView().loadUrl("http://" + addr + "/");
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FeigramStoragePlugin.class);
        Intent service = new Intent(this, FeigramEngineService.class);
        if (android.os.Build.VERSION.SDK_INT >= 26) startForegroundService(service);
        else startService(service);
        super.onCreate(savedInstanceState);
        bindService(service, connection, BIND_AUTO_CREATE);
        IntentFilter filter = new IntentFilter(FeigramEngineService.ACTION_ENGINE_READY);
        registerReceiver(engineReadyReceiver, filter);
        if (android.os.Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 2001);
        }
    }

    @Override
    protected void load() {
        String saved = prefs().getString(FeigramEngineService.PREF_ADDRESS, "");
        if (!saved.isEmpty()) {
            applyGatewayConfig(saved);
            super.load();
            bindJavaScriptBridge();
            return;
        }
        // 首次冷启动：后台等待引擎就绪，避免主线程阻塞触发 ANR。
        new Thread(() -> {
            String addr = waitForAddress(15000);
            new Handler(Looper.getMainLooper()).post(() -> {
                if (!addr.isEmpty()) {
                    applyGatewayConfig(addr);
                } else {
                    this.config = new CapConfig.Builder(this)
                            .setBackgroundColor("#0f1117")
                            .create();
                }
                super.load();
                bindJavaScriptBridge();
            });
        }, "feigram-wait-engine").start();
    }

    private void applyGatewayConfig(String addr) {
        currentAddress = addr;
        this.config = new CapConfig.Builder(this)
                .setServerUrl("http://" + addr + "/")
                .setBackgroundColor("#0f1117")
                .create();
    }

    private void bindJavaScriptBridge() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        getBridge().getWebView().addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void pickDownloadDir() {
                runOnUiThread(MainActivity.this::launchSafPicker);
            }
        }, "FeigramAndroid");
    }

    private String waitForAddress(long maxMs) {
        long deadline = System.currentTimeMillis() + maxMs;
        while (System.currentTimeMillis() < deadline) {
            String addr = prefs().getString(FeigramEngineService.PREF_ADDRESS, "");
            if (!addr.isEmpty()) return addr;
            try {
                Thread.sleep(150);
            } catch (InterruptedException e) {
                return "";
            }
        }
        return "";
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(FeigramEngineService.PREF_NAME, MODE_PRIVATE);
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(0, MENU_PICK_DIR, 0, "选择下载目录");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == MENU_PICK_DIR) {
            launchSafPicker();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    private void launchSafPicker() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        safLauncher.launch(intent);
    }

    private void handleSafResult(int resultCode, Intent data) {
        if (resultCode != RESULT_OK || data == null || data.getData() == null) return;
        Uri treeUri = data.getData();
        try {
            getContentResolver().takePersistableUriPermission(treeUri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            String docId = android.provider.DocumentsContract.getTreeDocumentId(treeUri);
            String[] parts = docId.split(":", 2);
            String rel = parts.length > 1 ? parts[1] : "";
            File dir = "primary".equalsIgnoreCase(parts[0])
                    ? new File(android.os.Environment.getExternalStorageDirectory(), rel)
                    : new File("/storage/" + parts[0], rel);
            if (!dir.exists() || !dir.canWrite()) {
                Toast.makeText(this, "已授权，但该目录无法直接映射为文件路径", Toast.LENGTH_LONG).show();
                return;
            }
            applyDownloadDir(dir.getAbsolutePath());
            prefs().edit().putString(FeigramEngineService.PREF_DOWNLOAD_URI, treeUri.toString()).apply();
            Toast.makeText(this, "下载目录：" + dir.getAbsolutePath(), Toast.LENGTH_LONG).show();
        } catch (Exception e) {
            Toast.makeText(this, "目录授权失败：" + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    public void applyDownloadDir(String path) {
        prefs().edit().putString(FeigramEngineService.PREF_DOWNLOAD_DIR, path).apply();
        if (bound && engineService != null) {
            engineService.setDownloadDir(path);
        }
    }

    @Override
    public void onDestroy() {
        if (bound) unbindService(connection);
        unregisterReceiver(engineReadyReceiver);
        super.onDestroy();
    }
}
