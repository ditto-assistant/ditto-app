package ai.omniaura.ditto;

import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Device-only X OAuth 2.0 PKCE authentication and AndroidKeyStore vault plugin.
 *
 * Security invariants:
 * - Access and refresh tokens are sealed with AndroidKeyStore AES-256-GCM and
 *   never leave the device or cross the WebView bridge to JavaScript.
 * - Token exchange, profile lookup, and revocation strictly verify the target
 *   URL host is `api.x.com` over HTTPS; Ditto cloud never receives tokens.
 * - Disconnect immediately increments sessionGeneration, cancels any pending
 *   OAuth handoff, calls X `/2/oauth2/revoke`, and unconditionally deletes the
 *   local encrypted store.
 */
@CapacitorPlugin(name = "DittoXLocalAuth")
public class DittoXLocalAuthPlugin extends Plugin {
    private static final String CALLBACK_SCHEME = "ai.omniaura.ditto";
    private static final String CALLBACK_HOST = "x";
    private static final String CALLBACK_PATH = "/callback";
    private static final String AUTHORIZE_ENDPOINT = "https://x.com/i/oauth2/authorize";
    private static final String TOKEN_ENDPOINT = "https://api.x.com/2/oauth2/token";
    private static final String REVOKE_ENDPOINT = "https://api.x.com/2/oauth2/revoke";
    private static final String USERS_ME_ENDPOINT =
        "https://api.x.com/2/users/me?user.fields=profile_image_url,username,name";
    private static final Set<String> ALLOWED_API_HOSTS = new HashSet<>(
        Arrays.asList("api.x.com", "upload.x.com")
    );
    private static final int NETWORK_TIMEOUT_MS = 10_000;

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final AtomicLong sessionGeneration = new AtomicLong(0);
    private final Object pendingLock = new Object();

    private DittoXLocalKeystore keystore;
    private PendingOAuth pending;

    private static final class PendingOAuth {
        final PluginCall call;
        final String clientId;
        final String redirectUri;
        final String state;
        final String codeVerifier;
        final List<String> scopes;
        final long generation;

        PendingOAuth(
            PluginCall call,
            String clientId,
            String redirectUri,
            String state,
            String codeVerifier,
            List<String> scopes,
            long generation
        ) {
            this.call = call;
            this.clientId = clientId;
            this.redirectUri = redirectUri;
            this.state = state;
            this.codeVerifier = codeVerifier;
            this.scopes = scopes;
            this.generation = generation;
        }
    }

    @Override
    public void load() {
        keystore = new DittoXLocalKeystore(getContext());
    }

    @PluginMethod
    public void status(PluginCall call) {
        String clientId = trimOrEmpty(call.getString("clientId"));
        executor.execute(() -> {
            boolean available = keystore != null && keystore.isAvailable();
            JSONObject session = available ? readSessionJson() : null;
            boolean pendingAuth;
            synchronized (pendingLock) {
                pendingAuth = pending != null;
            }
            call.resolve(
                sanitizedStatus(session, available, pendingAuth, !clientId.isEmpty())
            );
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        PendingOAuth cancelled;
        synchronized (pendingLock) {
            cancelled = pending;
            pending = null;
        }
        if (cancelled != null) {
            cancelled.call.reject("X sign-in was cancelled.", "cancelled");
        }
        JSObject result = new JSObject();
        result.put("cancelled", cancelled != null);
        call.resolve(result);
    }

    @PluginMethod
    public void connect(PluginCall call) {
        if (keystore == null || !keystore.isAvailable()) {
            call.reject("Android KeyStore is unavailable.", "unavailable");
            return;
        }
        String clientId = trimOrEmpty(call.getString("clientId"));
        if (clientId.isEmpty()) {
            call.reject("X OAuth client ID is not configured.", "missing_client_id");
            return;
        }
        String redirectUri = trimOrEmpty(call.getString("redirectUri"));
        if (redirectUri.isEmpty()) {
            redirectUri = CALLBACK_SCHEME + "://" + CALLBACK_HOST + CALLBACK_PATH;
        }

        List<String> scopes = readScopes(call.getArray("scopes"));
        String codeVerifier = randomBase64Url(64);
        String codeChallenge = sha256Base64Url(codeVerifier);
        String state = randomBase64Url(32);

        synchronized (pendingLock) {
            if (pending != null) {
                call.reject("An X sign-in is already in progress.", "already_in_progress");
                return;
            }
            pending = new PendingOAuth(
                call,
                clientId,
                redirectUri,
                state,
                codeVerifier,
                scopes,
                sessionGeneration.get()
            );
        }

        Uri authorizeUri = Uri.parse(AUTHORIZE_ENDPOINT)
            .buildUpon()
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", redirectUri)
            .appendQueryParameter("scope", String.join(" ", scopes))
            .appendQueryParameter("state", state)
            .appendQueryParameter("code_challenge", codeChallenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .build();

        Intent browserIntent = new Intent(Intent.ACTION_VIEW, authorizeUri);
        browserIntent.addCategory(Intent.CATEGORY_BROWSABLE);
        try {
            getActivity().startActivity(browserIntent);
        } catch (Exception ignored) {
            synchronized (pendingLock) {
                pending = null;
            }
            call.reject("Could not open browser for X sign-in.", "failed");
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null || intent.getData() == null) {
            return;
        }
        Uri data = intent.getData();
        if (
            !CALLBACK_SCHEME.equalsIgnoreCase(data.getScheme()) ||
            !CALLBACK_HOST.equalsIgnoreCase(data.getHost()) ||
            !CALLBACK_PATH.equals(data.getPath())
        ) {
            return;
        }

        PendingOAuth active;
        synchronized (pendingLock) {
            active = pending;
            pending = null;
        }
        if (active == null) {
            return;
        }

        String receivedState = trimOrEmpty(data.getQueryParameter("state"));
        if (!constantTimeEquals(active.state, receivedState)) {
            active.call.reject("X OAuth state mismatch.", "state_mismatch");
            return;
        }

        String oauthError = trimOrEmpty(data.getQueryParameter("error"));
        if (!oauthError.isEmpty()) {
            active.call.reject(
                "X authorization failed.",
                "access_denied".equals(oauthError) ? "access_denied" : "failed"
            );
            return;
        }

        String authCode = trimOrEmpty(data.getQueryParameter("code"));
        if (authCode.isEmpty()) {
            active.call.reject("Missing X authorization code.", "failed");
            return;
        }

        executor.execute(() -> exchangeAndStore(active, authCode));
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        String clientId = trimOrEmpty(call.getString("clientId"));
        sessionGeneration.incrementAndGet();
        PendingOAuth cancelled;
        synchronized (pendingLock) {
            cancelled = pending;
            pending = null;
        }
        if (cancelled != null) {
            cancelled.call.reject("X sign-in was cancelled.", "cancelled");
        }

        executor.execute(() -> {
            boolean revokedRemotely = true;
            String revokeErrorCode = null;
            try {
                JSONObject session = readSessionJson();
                if (session != null) {
                    if (clientId.isEmpty()) {
                        revokedRemotely = false;
                        revokeErrorCode = "missing_client_id";
                    } else {
                        String refresh = session.optString("refreshToken", "");
                        if (!refresh.isEmpty() && !revokeSingleToken(clientId, refresh, "refresh_token")) {
                            revokedRemotely = false;
                            revokeErrorCode = "revoke_http_failed";
                        }
                        String access = session.optString("accessToken", "");
                        if (!access.isEmpty() && !revokeSingleToken(clientId, access, "access_token")) {
                            revokedRemotely = false;
                            revokeErrorCode = "revoke_http_failed";
                        }
                    }
                }
            } catch (Exception ignored) {
                revokedRemotely = false;
                revokeErrorCode = "revoke_network_error";
            } finally {
                if (keystore != null) {
                    keystore.clear();
                }
            }

            JSObject result = new JSObject();
            result.put("disconnected", true);
            result.put("revokedRemotely", revokedRemotely);
            if (revokeErrorCode != null) {
                result.put("revokeErrorCode", revokeErrorCode);
            }
            call.resolve(result);
        });
    }

    private void exchangeAndStore(PendingOAuth active, String authCode) {
        try {
            if (active.generation != sessionGeneration.get()) {
                active.call.reject("X sign-in was cancelled.", "cancelled");
                return;
            }
            String form =
                "grant_type=authorization_code" +
                "&code=" + urlEncode(authCode) +
                "&redirect_uri=" + urlEncode(active.redirectUri) +
                "&client_id=" + urlEncode(active.clientId) +
                "&code_verifier=" + urlEncode(active.codeVerifier);

            JSONObject tokenJson = postFormToX(TOKEN_ENDPOINT, form);
            if (tokenJson == null) {
                active.call.reject("X token exchange failed.", "token_exchange_failed");
                return;
            }
            String accessToken = trimOrEmpty(tokenJson.optString("access_token", ""));
            if (accessToken.isEmpty()) {
                active.call.reject("X token exchange omitted access_token.", "token_exchange_failed");
                return;
            }
            String refreshToken = trimOrEmpty(tokenJson.optString("refresh_token", ""));
            String tokenType = trimOrEmpty(tokenJson.optString("token_type", "bearer"));
            double expiresIn = tokenJson.optDouble("expires_in", -1);
            String scopeStr = trimOrEmpty(tokenJson.optString("scope", ""));
            List<String> grantedScopes = scopeStr.isEmpty()
                ? active.scopes
                : Arrays.asList(scopeStr.split("\\s+"));

            JSONObject accountJson = fetchUsersMe(accessToken);
            if (accountJson == null) {
                active.call.reject("Failed to read connected X profile.", "profile_fetch_failed");
                return;
            }
            if (active.generation != sessionGeneration.get()) {
                active.call.reject("X sign-in was cancelled.", "cancelled");
                return;
            }

            JSONObject stored = new JSONObject();
            stored.put("accessToken", accessToken);
            if (!refreshToken.isEmpty()) {
                stored.put("refreshToken", refreshToken);
            }
            stored.put("tokenType", tokenType.isEmpty() ? "bearer" : tokenType);
            stored.put("scopes", new JSONArray(grantedScopes));
            if (expiresIn > 0) {
                stored.put("expiresAtMs", System.currentTimeMillis() + (long) (expiresIn * 1000L));
            }
            stored.put("connectedAt", isoNowUtc());
            stored.put("account", accountJson);

            if (keystore == null || !keystore.save(stored.toString())) {
                active.call.reject("Could not seal X token in Android KeyStore.", "unavailable");
                return;
            }
            active.call.resolve(sanitizedStatus(stored, true, false, true));
        } catch (Exception ignored) {
            active.call.reject("X sign-in failed.", "failed");
        }
    }

    private URL assertAllowedXUrl(String raw) throws Exception {
        URL url = new URL(raw);
        if (
            !"https".equalsIgnoreCase(url.getProtocol()) ||
            !ALLOWED_API_HOSTS.contains(url.getHost().toLowerCase(Locale.US))
        ) {
            throw new SecurityException("Disallowed X API host");
        }
        return url;
    }

    private JSONObject postFormToX(String endpoint, String formBody) {
        HttpURLConnection conn = null;
        try {
            URL url = assertAllowedXUrl(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(NETWORK_TIMEOUT_MS);
            conn.setReadTimeout(NETWORK_TIMEOUT_MS);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            conn.setRequestProperty("Accept", "application/json");
            byte[] bytes = formBody.getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = conn.getOutputStream()) {
                out.write(bytes);
            }
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                return null;
            }
            return new JSONObject(readStream(conn.getInputStream()));
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private JSONObject fetchUsersMe(String accessToken) {
        HttpURLConnection conn = null;
        try {
            URL url = assertAllowedXUrl(USERS_ME_ENDPOINT);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(NETWORK_TIMEOUT_MS);
            conn.setReadTimeout(NETWORK_TIMEOUT_MS);
            conn.setRequestProperty("Authorization", "Bearer " + accessToken);
            conn.setRequestProperty("Accept", "application/json");
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                return null;
            }
            JSONObject envelope = new JSONObject(readStream(conn.getInputStream()));
            JSONObject data = envelope.optJSONObject("data");
            if (data == null) return null;
            String id = trimOrEmpty(data.optString("id", ""));
            String username = trimOrEmpty(data.optString("username", ""));
            if (id.isEmpty() || username.isEmpty()) return null;
            String name = trimOrEmpty(data.optString("name", ""));
            String avatar = trimOrEmpty(data.optString("profile_image_url", ""));
            JSONObject out = new JSONObject();
            out.put("id", id);
            out.put("username", username);
            out.put("name", name.isEmpty() ? username : name);
            if (!avatar.isEmpty()) {
                out.put("profileImageUrl", avatar);
            }
            return out;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private boolean revokeSingleToken(String clientId, String token, String hint) {
        HttpURLConnection conn = null;
        try {
            URL url = assertAllowedXUrl(REVOKE_ENDPOINT);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(NETWORK_TIMEOUT_MS);
            conn.setReadTimeout(NETWORK_TIMEOUT_MS);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            conn.setRequestProperty("Accept", "application/json");
            String body =
                "token=" + urlEncode(token) +
                "&token_type_hint=" + urlEncode(hint) +
                "&client_id=" + urlEncode(clientId);
            try (OutputStream out = conn.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            return code >= 200 && code < 300;
        } catch (Exception ignored) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private JSONObject readSessionJson() {
        if (keystore == null) return null;
        String raw = keystore.read();
        if (raw == null || raw.isEmpty()) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    /** Returns strictly non-secret metadata to the WebView. Never includes tokens. */
    private JSObject sanitizedStatus(
        JSONObject session,
        boolean vaultAvailable,
        boolean pendingAuth,
        boolean clientConfigured
    ) {
        JSObject out = new JSObject();
        out.put("vaultAvailable", vaultAvailable);
        out.put("storageBackend", vaultAvailable ? "android_keystore" : "unavailable");
        out.put("pendingAuth", pendingAuth);
        out.put("clientConfigured", clientConfigured);
        if (session == null) {
            out.put("connected", false);
            out.put("account", JSONObject.NULL);
            out.put("scopes", new JSArray());
            out.put("connectedAt", JSONObject.NULL);
            out.put("expiresAtMs", JSONObject.NULL);
            out.put("canRefresh", false);
            return out;
        }
        out.put("connected", true);
        JSONObject account = session.optJSONObject("account");
        out.put("account", account != null ? account : JSONObject.NULL);
        JSONArray scopes = session.optJSONArray("scopes");
        out.put("scopes", scopes != null ? scopes : new JSArray());
        out.put("connectedAt", session.optString("connectedAt", null));
        if (session.has("expiresAtMs") && !session.isNull("expiresAtMs")) {
            out.put("expiresAtMs", session.optLong("expiresAtMs"));
        } else {
            out.put("expiresAtMs", JSONObject.NULL);
        }
        out.put("canRefresh", !trimOrEmpty(session.optString("refreshToken", "")).isEmpty());
        return out;
    }

    private static List<String> readScopes(JSArray arr) {
        List<String> scopes = new ArrayList<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String s = trimOrEmpty(arr.optString(i, ""));
                if (!s.isEmpty()) scopes.add(s);
            }
        }
        if (scopes.isEmpty()) {
            scopes.addAll(Arrays.asList(
                "tweet.read", "tweet.write", "users.read", "media.write",
                "dm.read", "dm.write", "offline.access"
            ));
        }
        return scopes;
    }

    private static String randomBase64Url(int byteCount) {
        byte[] bytes = new byte[byteCount];
        new SecureRandom().nextBytes(bytes);
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static String sha256Base64Url(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.US_ASCII));
            return Base64.encodeToString(digest, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        } catch (Exception err) {
            throw new IllegalStateException("SHA-256 unavailable", err);
        }
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a == null || b == null) return false;
        return MessageDigest.isEqual(
            a.getBytes(StandardCharsets.UTF_8),
            b.getBytes(StandardCharsets.UTF_8)
        );
    }

    private static String urlEncode(String value) throws Exception {
        return URLEncoder.encode(value, "UTF-8");
    }

    private static String readStream(InputStream in) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
        }
        return sb.toString();
    }

    private static String trimOrEmpty(String value) {
        return value == null ? "" : value.trim();
    }

    private static String isoNowUtc() {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date());
    }
}
