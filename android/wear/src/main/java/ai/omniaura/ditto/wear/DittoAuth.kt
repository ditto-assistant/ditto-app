package ai.omniaura.ditto.wear

import android.content.Context
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.ClearCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.FirebaseException
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthInvalidUserException
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.tasks.await
import java.io.IOException

/** Google sign-in on the watch itself, into the same Firebase account as the phone. */
class DittoAuth(private val auth: FirebaseAuth = FirebaseAuth.getInstance()) {
    val signedIn: Boolean get() = auth.currentUser != null
    val userId: String? get() = auth.currentUser?.uid

    /** [activity] must be an Activity: Credential Manager draws its sheet over it. */
    suspend fun signIn(activity: Context) {
        val google = GetGoogleIdOption.Builder()
            .setServerClientId(BuildConfig.GOOGLE_WEB_CLIENT_ID)
            // Also offer accounts that have never used Ditto on this watch.
            .setFilterByAuthorizedAccounts(false)
            .build()
        val credential = CredentialManager.create(activity)
            .getCredential(activity, GetCredentialRequest.Builder().addCredentialOption(google).build())
            .credential
        check(
            credential is CustomCredential &&
                credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL,
        ) { "Unexpected credential type ${credential.type}" }
        val idToken = GoogleIdTokenCredential.createFrom(credential.data).idToken
        auth.signInWithCredential(GoogleAuthProvider.getCredential(idToken, null)).await()
    }

    suspend fun signOut(context: Context) {
        auth.signOut()
        try {
            CredentialManager.create(context).clearCredentialState(ClearCredentialStateRequest())
        } catch (_: ClearCredentialException) {
            // Firebase is already signed out; this only forgets the account choice.
        }
    }

    /** Null once the account has to sign in again. */
    suspend fun token(forceRefresh: Boolean): String? = try {
        auth.currentUser?.getIdToken(forceRefresh)?.await()?.token
    } catch (_: FirebaseAuthInvalidUserException) {
        null
    } catch (e: FirebaseException) {
        // Callers treat it as any other failed request.
        throw IOException(e)
    }
}
