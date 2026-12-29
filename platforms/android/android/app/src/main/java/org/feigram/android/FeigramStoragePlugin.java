package org.feigram.android;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.util.Log;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

/**
 * SAF（Storage Access Framework）目录选择与持久化授权插件。
 * Android 11+ 无法直接写外部公共目录，用户通过系统文件选择器授权一次目录，
 * 应用即可持久读写并把路径注入 Go 下载引擎。
 */
@CapacitorPlugin(name = "FeigramStorage")
public class FeigramStoragePlugin extends Plugin {
    private static final String TAG = "FeigramStorage";

    @PluginMethod
    public void pickDownloadDir(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickResult");
    }

    @PluginMethod
    public void getDownloadDir(PluginCall call) {
        Context ctx = getContext();
        String uri = ctx.getSharedPreferences(FeigramEngineService.PREF_NAME, Context.MODE_PRIVATE)
                .getString(FeigramEngineService.PREF_DOWNLOAD_URI, "");
        String path = ctx.getSharedPreferences(FeigramEngineService.PREF_NAME, Context.MODE_PRIVATE)
                .getString(FeigramEngineService.PREF_DOWNLOAD_DIR, "");
        JSObject res = new JSObject();
        res.put("uri", uri);
        res.put("path", path);
        call.resolve(res);
    }

    @ActivityCallback
    public void handlePickResult(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null) {
            call.reject("用户取消了目录选择");
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("未获得目录 URI");
            return;
        }
        try {
            ContentResolver resolver = getContext().getContentResolver();
            int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            resolver.takePersistableUriPermission(treeUri, flags);

            String path = resolveTreePath(treeUri);
            Context ctx = getContext();
            ctx.getSharedPreferences(FeigramEngineService.PREF_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(FeigramEngineService.PREF_DOWNLOAD_URI, treeUri.toString())
                    .putString(FeigramEngineService.PREF_DOWNLOAD_DIR, path)
                    .apply();

            if (!path.isEmpty()) {
                if (getActivity() instanceof MainActivity) {
                    ((MainActivity) getActivity()).applyDownloadDir(path);
                }
            }
            JSObject res = new JSObject();
            res.put("uri", treeUri.toString());
            res.put("path", path);
            call.resolve(res);
        } catch (Exception e) {
            Log.e(TAG, "persist uri failed", e);
            call.reject("目录授权失败：" + e.getMessage());
        }
    }

    /** 将 SAF tree URI 解析为实际文件系统路径（主存储 / 常见外置卷）。 */
    private String resolveTreePath(Uri treeUri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            String[] parts = docId.split(":", 2);
            String type = parts[0];
            String rel = parts.length > 1 ? parts[1] : "";
            if ("primary".equalsIgnoreCase(type)) {
                File dir = new File(Environment.getExternalStorageDirectory(), rel);
                return ensureWritable(dir);
            }
            File volume = new File("/storage/" + type);
            if (volume.isDirectory()) {
                return ensureWritable(new File(volume, rel));
            }
        } catch (Exception e) {
            Log.w(TAG, "resolve tree uri: " + e.getMessage());
        }
        return "";
    }

    private String ensureWritable(File dir) {
        try {
            if (!dir.exists() && !dir.mkdirs()) return "";
            if (dir.canWrite()) return dir.getAbsolutePath();
        } catch (Exception ignored) {
        }
        return "";
    }
}
