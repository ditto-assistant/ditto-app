package ai.omniaura.ditto;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.text.TextUtils;
import android.util.Base64;
import android.util.Log;
import android.webkit.MimeTypeMap;
import androidx.core.app.Person;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Receives content another app shares into Ditto (DITTO-3110).
 *
 * The OS share sheet delivers ACTION_SEND / ACTION_SEND_MULTIPLE to
 * MainActivity. Shared streams are copied into this app's cache before the
 * granting app's URI permission lapses, and the web layer is told a share is
 * waiting. It takes the share with {@link #takePendingShares}, reads the files
 * through the WebView's file bridge and then calls {@link #discardShare}.
 *
 * {@link #setShareContacts} publishes the person's agents as Sharing Shortcuts,
 * so the share sheet's direct-share row offers each agent like a contact. A
 * share started from one of them carries the shortcut id, which names the agent.
 */
@CapacitorPlugin(name = "DittoShareTarget")
public class DittoShareTargetPlugin extends Plugin {
    private static final String TAG = "DittoShareTarget";
    static final String SHARE_CATEGORY = "ai.omniaura.ditto.category.SHARE_AGENT";
    static final String SHORTCUT_PREFIX = "agent:";
    private static final String SHARE_DIR = "ditto-shares";
    // The web layer re-checks sizes against the model's limits; this only
    // keeps one share from filling the cache.
    private static final long MAX_FILE_BYTES = 100L * 1024 * 1024;
    private static final int MAX_FILES = 20;
    private static final long STALE_SHARE_MS = 24L * 60 * 60 * 1000;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Map<String, JSObject> pending = Collections.synchronizedMap(new LinkedHashMap<>());

    @Override
    public void load() {
        io.execute(this::pruneStaleShares);
        Intent launch = getActivity() == null ? null : getActivity().getIntent();
        if (isShareIntent(launch)) {
            receive(launch);
            // A configuration change or process restore re-delivers the launch
            // intent; mark it handled so the share is not received twice.
            launch.setAction(Intent.ACTION_MAIN);
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (isShareIntent(intent)) receive(intent);
    }

    @Override
    protected void handleOnDestroy() {
        io.shutdown();
        super.handleOnDestroy();
    }

    static boolean isShareIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        return Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action);
    }

    private void receive(Intent intent) {
        // Copy on a worker: a shared video or a cloud-backed document can take
        // seconds to stream. The intent's URI grant lasts while the activity
        // that received it is alive, which covers this copy.
        final Intent share = new Intent(intent);
        io.execute(() -> {
            try {
                JSObject payload = readShare(share);
                if (payload == null) return;
                pending.put(payload.getString("id"), payload);
                JSObject event = new JSObject();
                event.put("id", payload.getString("id"));
                notifyListeners("shareReceived", event, true);
            } catch (Exception error) {
                Log.e(TAG, "Could not receive shared content", error);
            }
        });
    }

    private JSObject readShare(Intent intent) throws Exception {
        String id = UUID.randomUUID().toString();
        JSObject payload = new JSObject();
        payload.put("id", id);
        payload.put("receivedAt", System.currentTimeMillis());

        String shortcutId = intent.getStringExtra(Intent.EXTRA_SHORTCUT_ID);
        if (shortcutId != null && shortcutId.startsWith(SHORTCUT_PREFIX)) {
            payload.put("targetAgentId", shortcutId.substring(SHORTCUT_PREFIX.length()));
        }

        CharSequence subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        if (subject == null) subject = intent.getCharSequenceExtra(Intent.EXTRA_TITLE);
        if (!TextUtils.isEmpty(subject)) payload.put("title", subject.toString());

        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction()) && text == null) {
            ArrayList<CharSequence> texts = intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT);
            if (texts != null && !texts.isEmpty()) text = TextUtils.join("\n", texts);
        }
        if (!TextUtils.isEmpty(text)) payload.put("text", text.toString());

        List<Uri> streams = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> uris = streamList(intent);
            if (uris != null) streams.addAll(uris);
        } else {
            Uri uri = streamExtra(intent);
            if (uri != null) streams.add(uri);
        }
        if (streams.isEmpty() && intent.getClipData() != null) {
            for (int i = 0; i < intent.getClipData().getItemCount(); i++) {
                Uri uri = intent.getClipData().getItemAt(i).getUri();
                if (uri != null) streams.add(uri);
            }
        }

        JSArray files = new JSArray();
        int skipped = 0;
        File dir = new File(new File(getContext().getCacheDir(), SHARE_DIR), id);
        for (Uri uri : streams) {
            if (files.length() >= MAX_FILES) {
                skipped++;
                continue;
            }
            JSObject file = copyStream(uri, dir, intent.getType());
            if (file == null) skipped++;
            else files.put(file);
        }
        payload.put("files", files);
        if (skipped > 0) payload.put("skippedFiles", skipped);

        if (files.length() == 0 && !payload.has("text") && !payload.has("title")) {
            deleteRecursively(dir);
            // Still tell the app when files were shared but none could be
            // read, so the person hears why nothing arrived.
            if (skipped == 0) return null;
        }
        return payload;
    }

    @SuppressWarnings("deprecation")
    private static Uri streamExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        }
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    @SuppressWarnings("deprecation")
    private static ArrayList<Uri> streamList(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
        }
        return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
    }

    private JSObject copyStream(Uri uri, File dir, String intentType) {
        // Never copy one of this app's own files: a share intent naming
        // file:// paths could otherwise read private app data into a message.
        if (!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            Log.w(TAG, "Ignoring non-content shared URI");
            return null;
        }
        ContentResolver resolver = getContext().getContentResolver();
        String name = null;
        long declaredSize = -1;
        try (Cursor cursor = resolver.query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (nameIndex >= 0) name = cursor.getString(nameIndex);
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) declaredSize = cursor.getLong(sizeIndex);
            }
        } catch (Exception error) {
            Log.w(TAG, "Could not read shared file metadata", error);
        }
        if (declaredSize > MAX_FILE_BYTES) return null;

        String mimeType = resolver.getType(uri);
        if (mimeType == null) mimeType = intentType;
        if (mimeType == null || mimeType.endsWith("/*")) mimeType = "application/octet-stream";
        name = safeFileName(name, mimeType);

        if (!dir.exists() && !dir.mkdirs()) return null;
        File target = uniqueFile(dir, name);
        long written = 0;
        try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(target)) {
            if (in == null) return null;
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) {
                written += read;
                if (written > MAX_FILE_BYTES) {
                    out.close();
                    //noinspection ResultOfMethodCallIgnored
                    target.delete();
                    return null;
                }
                out.write(buffer, 0, read);
            }
        } catch (Exception error) {
            Log.w(TAG, "Could not copy shared file", error);
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            return null;
        }

        JSObject file = new JSObject();
        file.put("path", target.getAbsolutePath());
        file.put("name", target.getName());
        file.put("mimeType", mimeType);
        file.put("size", written);
        return file;
    }

    static String safeFileName(String name, String mimeType) {
        String cleaned = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        while (cleaned.startsWith(".")) cleaned = cleaned.substring(1);
        if (cleaned.isEmpty()) cleaned = "shared";
        if (cleaned.length() > 120) cleaned = cleaned.substring(cleaned.length() - 120);
        if (!cleaned.contains(".")) {
            String extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType);
            if (extension != null) cleaned = cleaned + "." + extension;
        }
        return cleaned;
    }

    private static File uniqueFile(File dir, String name) {
        File candidate = new File(dir, name);
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String extension = dot > 0 ? name.substring(dot) : "";
        for (int i = 2; candidate.exists(); i++) candidate = new File(dir, base + " (" + i + ")" + extension);
        return candidate;
    }

    @PluginMethod
    public void takePendingShares(PluginCall call) {
        JSArray shares = new JSArray();
        synchronized (pending) {
            for (JSObject share : pending.values()) shares.put(share);
            pending.clear();
        }
        JSObject result = new JSObject();
        result.put("shares", shares);
        call.resolve(result);
    }

    @PluginMethod
    public void discardShare(PluginCall call) {
        String id = call.getString("id");
        if (id == null || !id.matches("[0-9a-fA-F-]{36}")) {
            call.reject("A share id is required");
            return;
        }
        pending.remove(id);
        io.execute(() -> deleteRecursively(new File(new File(getContext().getCacheDir(), SHARE_DIR), id)));
        call.resolve();
    }

    /**
     * Publishes agents as direct-share targets. Replaces the previous set:
     * agents that are gone stop being offered.
     */
    @PluginMethod
    public void setShareContacts(PluginCall call) {
        JSArray contacts = call.getArray("contacts");
        if (contacts == null) contacts = new JSArray();
        final JSArray input = contacts;
        io.execute(() -> {
            try {
                Context context = getContext();
                int limit = Math.max(1, ShortcutManagerCompat.getMaxShortcutCountPerActivity(context));
                List<ShortcutInfoCompat> shortcuts = new ArrayList<>();
                Set<String> keep = new HashSet<>();
                for (int i = 0; i < input.length() && shortcuts.size() < limit; i++) {
                    JSONObject contact = input.optJSONObject(i);
                    if (contact == null) continue;
                    String agentId = contact.optString("id", "");
                    String name = contact.optString("name", "").trim();
                    if (agentId.isEmpty() || name.isEmpty()) continue;
                    String shortcutId = SHORTCUT_PREFIX + agentId;
                    keep.add(shortcutId);
                    IconCompat icon = decodeIcon(contact.optString("icon", ""));
                    Person person = new Person.Builder().setName(name).setKey(agentId).setIcon(icon).build();
                    Intent open = new Intent(Intent.ACTION_MAIN).setClassName(context, MainActivity.class.getName());
                    shortcuts.add(
                        new ShortcutInfoCompat.Builder(context, shortcutId)
                            .setShortLabel(name)
                            .setLongLabel(name)
                            .setIcon(icon)
                            .setPerson(person)
                            .setLongLived(true)
                            .setRank(shortcuts.size())
                            .setCategories(Collections.singleton(SHARE_CATEGORY))
                            .setIntent(open)
                            .build()
                    );
                }
                List<String> stale = new ArrayList<>();
                for (ShortcutInfoCompat existing : ShortcutManagerCompat.getShortcuts(
                    context,
                    ShortcutManagerCompat.FLAG_MATCH_DYNAMIC | ShortcutManagerCompat.FLAG_MATCH_CACHED
                )) {
                    if (existing.getId().startsWith(SHORTCUT_PREFIX) && !keep.contains(existing.getId())) {
                        stale.add(existing.getId());
                    }
                }
                if (!stale.isEmpty()) ShortcutManagerCompat.removeLongLivedShortcuts(context, stale);
                boolean published = ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts);
                JSObject result = new JSObject();
                result.put("published", published ? shortcuts.size() : 0);
                call.resolve(result);
            } catch (Exception error) {
                Log.e(TAG, "Could not publish share contacts", error);
                call.reject("Could not publish share contacts");
            }
        });
    }

    private IconCompat decodeIcon(String dataUrl) {
        if (dataUrl != null && dataUrl.startsWith("data:image/")) {
            int comma = dataUrl.indexOf(',');
            if (comma > 0) {
                try {
                    byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
                    Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                    if (bitmap != null) return IconCompat.createWithAdaptiveBitmap(bitmap);
                } catch (IllegalArgumentException error) {
                    Log.w(TAG, "Ignoring an unreadable agent icon", error);
                }
            }
        }
        return IconCompat.createWithResource(getContext(), R.mipmap.ic_launcher);
    }

    private void pruneStaleShares() {
        File root = new File(getContext().getCacheDir(), SHARE_DIR);
        File[] shares = root.listFiles();
        if (shares == null) return;
        long cutoff = System.currentTimeMillis() - STALE_SHARE_MS;
        for (File share : shares) {
            if (share.lastModified() < cutoff) deleteRecursively(share);
        }
    }

    private static void deleteRecursively(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteRecursively(child);
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }
}
