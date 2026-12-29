package org.feigram.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

import enginemobile.Engine;

/**
 * Feigram 原生引擎前台服务：托管 Go MTProto 引擎与单端口本地网关，
 * 通过常驻通知保障后台下载不被系统轻易回收。
 */
public class FeigramEngineService extends Service {
    private static final String TAG = "FeigramEngine";
    public static final String ACTION_ENGINE_READY = "org.feigram.android.ENGINE_READY";
    public static final String EXTRA_ADDRESS = "address";
    public static final String PREF_NAME = "feigram_engine";
    public static final String PREF_ADDRESS = "engine_addr";
    public static final String PREF_DOWNLOAD_URI = "download_tree_uri";
    public static final String PREF_DOWNLOAD_DIR = "download_dir";
    private static final String CHANNEL_ID = "feigram_engine";

    private Engine engine;
    private final LocalBinder binder = new LocalBinder();

    public class LocalBinder extends android.os.Binder {
        public FeigramEngineService getService() {
            return FeigramEngineService.this;
        }
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        startForegroundNotification();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (engine != null) {
            return START_STICKY;
        }
        new Thread(this::startEngine, "feigram-engine-init").start();
        return START_STICKY;
    }

    private void startForegroundNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID, "Feigram 引擎", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("本地 Telegram 引擎与下载服务");
            nm.createNotificationChannel(channel);
        }
        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("Feigram 引擎运行中")
                .setContentText("本地 MTProto 与下载服务")
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
        startForeground(1001, notification);
    }

    private void startEngine() {
        try {
            File root = getFilesDir();
            File dataDir = new File(root, "engine-data");
            File webRoot = new File(root, "webroot");
            if (!dataDir.exists() && !dataDir.mkdirs()) throw new IOException("mkdir engine-data failed");
            unpackAssets("public", webRoot);

            SharedPreferences prefs = getSharedPreferences(PREF_NAME, MODE_PRIVATE);
            String downloadDir = prefs.getString(PREF_DOWNLOAD_DIR, "");
            String version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            if (version == null || version.isEmpty()) version = "2.6.78";

            Engine next = new Engine(dataDir.getAbsolutePath(), version);
            String addr = next.start(webRoot.getAbsolutePath(), downloadDir, "", "");
            engine = next;

            prefs.edit().putString(PREF_ADDRESS, addr).apply();
            Intent ready = new Intent(ACTION_ENGINE_READY);
            ready.setPackage(getPackageName());
            ready.putExtra(EXTRA_ADDRESS, addr);
            sendBroadcast(ready);
            Log.i(TAG, "engine ready at " + addr);
        } catch (Exception e) {
            Log.e(TAG, "engine start failed", e);
        }
    }

    private void unpackAssets(String assetPath, File target) throws IOException {
        String[] names = getAssets().list(assetPath);
        if (names == null) return;
        if (!target.exists() && !target.mkdirs()) throw new IOException("mkdir " + target);
        for (String name : names) {
            String childAsset = assetPath + "/" + name;
            File childFile = new File(target, name);
            if (isAssetDirectory(childAsset)) {
                unpackAssets(childAsset, childFile);
            } else {
                copyAsset(childAsset, childFile);
            }
        }
    }

    private boolean isAssetDirectory(String path) {
        String[] children = null;
        try {
            children = getAssets().list(path);
        } catch (IOException ignored) {
        }
        return children != null && children.length > 0;
    }

    private void copyAsset(String assetPath, File target) throws IOException {
        // 已存在且长度一致时跳过（builtin-api.json 凭据更新时由 build.sh 触发版本号变化，下面强制覆盖凭据文件）
        if (target.exists() && target.length() > 0 && !assetPath.endsWith("builtin-api.json")) return;
        try (InputStream in = getAssets().open(assetPath); OutputStream out = new FileOutputStream(target)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    public String getAddress() {
        if (engine != null) {
            String addr = engine.address();
            if (addr != null && !addr.isEmpty()) return addr;
        }
        return getSharedPreferences(PREF_NAME, MODE_PRIVATE).getString(PREF_ADDRESS, "");
    }

    public void setDownloadDir(String path) {
        if (engine == null || path == null || path.isEmpty()) return;
        try {
            engine.setDownloadDir(path);
            getSharedPreferences(PREF_NAME, MODE_PRIVATE).edit().putString(PREF_DOWNLOAD_DIR, path).apply();
        } catch (Exception e) {
            Log.w(TAG, "setDownloadDir failed: " + e.getMessage());
        }
    }

    @Override
    public void onDestroy() {
        if (engine != null) {
            try {
                engine.stop();
            } catch (Exception e) {
                Log.w(TAG, "engine stop: " + e.getMessage());
            }
            engine = null;
        }
        super.onDestroy();
    }
}
