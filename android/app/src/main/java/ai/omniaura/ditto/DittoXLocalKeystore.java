package ai.omniaura.ditto;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Device-only encrypted vault backed by AndroidKeyStore AES-256-GCM.
 *
 * The AES master key lives inside AndroidKeyStore and cannot be exported off
 * the device, so even if app storage were copied elsewhere, the ciphertext
 * cannot be decrypted. Fails closed if AndroidKeyStore is unavailable.
 */
final class DittoXLocalKeystore {
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "ai.omniaura.ditto.x_local_auth.aes256";
    private static final String PREFS_NAME = "ditto_x_local_auth_sealed";
    private static final String ENTRY_IV = "session_iv";
    private static final String ENTRY_CT = "session_ct";
    private static final String CIPHER_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    private final SharedPreferences prefs;

    DittoXLocalKeystore(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(
            PREFS_NAME,
            Context.MODE_PRIVATE
        );
    }

    boolean isAvailable() {
        try {
            getOrCreateKey();
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    boolean save(String plaintextJson) {
        if (plaintextJson == null || plaintextJson.isEmpty()) {
            return false;
        }
        try {
            SecretKey key = getOrCreateKey();
            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] ciphertext = cipher.doFinal(plaintextJson.getBytes(StandardCharsets.UTF_8));
            return prefs.edit()
                .putString(ENTRY_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                .putString(ENTRY_CT, Base64.encodeToString(ciphertext, Base64.NO_WRAP))
                .commit();
        } catch (Exception ignored) {
            return false;
        }
    }

    String read() {
        String ivB64 = prefs.getString(ENTRY_IV, null);
        String ctB64 = prefs.getString(ENTRY_CT, null);
        if (ivB64 == null || ctB64 == null) {
            return null;
        }
        try {
            SecretKey key = getExistingKey();
            if (key == null) {
                return null;
            }
            byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            byte[] ciphertext = Base64.decode(ctB64, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] plaintext = cipher.doFinal(ciphertext);
            return new String(plaintext, StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return null;
        }
    }

    void clear() {
        prefs.edit().remove(ENTRY_IV).remove(ENTRY_CT).commit();
    }

    private SecretKey getExistingKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            return null;
        }
        return (SecretKey) ks.getKey(KEY_ALIAS, null);
    }

    private SecretKey getOrCreateKey() throws Exception {
        SecretKey existing = getExistingKey();
        if (existing != null) {
            return existing;
        }
        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            ANDROID_KEYSTORE
        );
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build();
        generator.init(spec);
        return generator.generateKey();
    }
}
