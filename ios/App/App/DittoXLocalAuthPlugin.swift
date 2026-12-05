import AuthenticationServices
import Capacitor
import CryptoKit
import Foundation
import Security
import UIKit

/// Device-only X OAuth 2.0 PKCE authentication and iOS Keychain storage.
///
/// Security invariants:
/// - Access and refresh tokens are stored exclusively in the iOS Keychain with
///   `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (never synced to iCloud
///   or included in device backups).
/// - All token exchange, profile lookup, and revocation HTTP requests talk
///   directly to `https://api.x.com` from the device; Ditto cloud never
///   receives any token, auth code, or PKCE verifier.
/// - Raw tokens NEVER cross the Capacitor WebView bridge to JavaScript; JS only
///   receives sanitized connection status and account metadata.
@objc(DittoXLocalAuthPlugin)
public class DittoXLocalAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "DittoXLocalAuthPlugin"
    public let jsName = "DittoXLocalAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
    ]

    private static let keychainService = "ai.omniaura.ditto.x-local-auth"
    private static let keychainAccount = "oauth2-pkce-session"
    private static let callbackScheme = "ai.omniaura.ditto"
    private static let authorizeEndpoint = "https://x.com/i/oauth2/authorize"
    private static let tokenEndpoint = "https://api.x.com/2/oauth2/token"
    private static let revokeEndpoint = "https://api.x.com/2/oauth2/revoke"
    private static let usersMeEndpoint = "https://api.x.com/2/users/me?user.fields=profile_image_url,username,name"
    private static let allowedApiHosts: Set<String> = ["api.x.com", "upload.x.com"]

    private let stateQueue = DispatchQueue(label: "ai.omniaura.ditto.x-local-auth")
    private var activeAuthSession: ASWebAuthenticationSession?
    private var activeTasks: Set<URLSessionTask> = []
    private var sessionGeneration: UInt64 = 0

    private struct StoredAccount: Codable {
        let id: String
        let username: String
        let name: String
        let profileImageUrl: String?
    }

    private struct StoredSession: Codable {
        let accessToken: String
        let refreshToken: String?
        let tokenType: String
        let scopes: [String]
        let expiresAtMs: Double?
        let connectedAt: String
        let account: StoredAccount
    }

    private struct XTokenResponse: Decodable {
        let access_token: String?
        let refresh_token: String?
        let token_type: String?
        let expires_in: Double?
        let scope: String?
    }

    private struct XUsersMeEnvelope: Decodable {
        struct UserData: Decodable {
            let id: String?
            let username: String?
            let name: String?
            let profile_image_url: String?
        }
        let data: UserData?
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = bridge?.viewController?.view.window {
            return window
        }
        for scene in UIApplication.shared.connectedScenes {
            if let windowScene = scene as? UIWindowScene,
               let keyWindow = windowScene.windows.first(where: { $0.isKeyWindow }) {
                return keyWindow
            }
        }
        return ASPresentationAnchor()
    }

    @objc func status(_ call: CAPPluginCall) {
        let clientId = (call.getString("clientId") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        stateQueue.async {
            let session = self.readKeychainSession()
            let pending = self.activeAuthSession != nil
            call.resolve(self.sanitizedStatusDict(session: session, pendingAuth: pending, clientConfigured: !clientId.isEmpty))
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        stateQueue.async {
            let hadPending = self.activeAuthSession != nil
            self.cancelActiveSessionLocked()
            call.resolve(["cancelled": hadPending])
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        let clientId = (call.getString("clientId") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clientId.isEmpty else {
            call.reject("X OAuth client ID is not configured.", "missing_client_id")
            return
        }
        let redirectUri = (call.getString("redirectUri") ?? "ai.omniaura.ditto://x/callback")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let scopes = call.getArray("scopes", String.self) ?? [
            "tweet.read", "tweet.write", "users.read", "media.write",
            "dm.read", "dm.write", "offline.access",
        ]

        guard let verifier = Self.randomBase64Url(byteCount: 64),
              let state = Self.randomBase64Url(byteCount: 32) else {
            call.reject("Could not generate cryptographic PKCE parameters.", "failed")
            return
        }
        let challenge = Self.sha256Base64Url(verifier)

        var components = URLComponents(string: Self.authorizeEndpoint)
        components?.queryItems = [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirectUri),
            URLQueryItem(name: "scope", value: scopes.joined(separator: " ")),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
        ]
        guard let authorizeURL = components?.url else {
            call.reject("Could not construct X authorization URL.", "failed")
            return
        }

        stateQueue.async {
            if self.activeAuthSession != nil {
                call.reject("An X sign-in is already in progress.", "already_in_progress")
                return
            }
            let generation = self.sessionGeneration

            DispatchQueue.main.async {
                let authSession = ASWebAuthenticationSession(
                    url: authorizeURL,
                    callbackURLScheme: Self.callbackScheme
                ) { [weak self] callbackURL, error in
                    guard let self else { return }
                    self.stateQueue.async {
                        self.activeAuthSession = nil
                        if generation != self.sessionGeneration {
                            call.reject("X sign-in was cancelled.", "cancelled")
                            return
                        }
                        if let authError = error as? ASWebAuthenticationSessionError,
                           authError.code == .canceledLogin {
                            call.reject("X sign-in was cancelled.", "cancelled")
                            return
                        }
                        if error != nil {
                            call.reject("X sign-in failed.", "failed")
                            return
                        }
                        guard let callbackURL,
                              let parsed = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false) else {
                            call.reject("Invalid X callback URL.", "failed")
                            return
                        }
                        let query = Dictionary(uniqueKeysWithValues: (parsed.queryItems ?? []).compactMap { item -> (String, String)? in
                            guard let val = item.value else { return nil }
                            return (item.name, val)
                        })
                        guard query["state"] == state else {
                            call.reject("X OAuth state mismatch.", "state_mismatch")
                            return
                        }
                        if let oauthErr = query["error"] {
                            let code = oauthErr == "access_denied" ? "access_denied" : "failed"
                            call.reject("X authorization denied.", code)
                            return
                        }
                        guard let authCode = query["code"], !authCode.isEmpty else {
                            call.reject("Missing X authorization code.", "failed")
                            return
                        }

                        self.exchangeAndStore(
                            clientId: clientId,
                            code: authCode,
                            redirectUri: redirectUri,
                            codeVerifier: verifier,
                            requestedScopes: scopes,
                            generation: generation,
                            call: call
                        )
                    }
                }
                authSession.presentationContextProvider = self
                authSession.prefersEphemeralWebBrowserSession = false
                self.stateQueue.async {
                    self.activeAuthSession = authSession
                }
                if !authSession.start() {
                    self.stateQueue.async {
                        self.activeAuthSession = nil
                    }
                    call.reject("Could not start X sign-in session.", "failed")
                }
            }
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        let clientId = (call.getString("clientId") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        stateQueue.async {
            // Immediately invalidate generation, cancel pending auth, and abort in-flight tasks.
            self.sessionGeneration &+= 1
            self.cancelActiveSessionLocked()
            for task in self.activeTasks {
                task.cancel()
            }
            self.activeTasks.removeAll()

            let existing = self.readKeychainSession()
            guard let existing else {
                self.deleteKeychainSession()
                call.resolve([
                    "disconnected": true,
                    "revokedRemotely": true,
                ])
                return
            }

            if clientId.isEmpty {
                self.deleteKeychainSession()
                call.resolve([
                    "disconnected": true,
                    "revokedRemotely": false,
                    "revokeErrorCode": "missing_client_id",
                ])
                return
            }

            var targets: [(String, String)] = []
            if let refresh = existing.refreshToken, !refresh.isEmpty {
                targets.append((refresh, "refresh_token"))
            }
            targets.append((existing.accessToken, "access_token"))

            let group = DispatchGroup()
            var allOk = true
            let resultQueue = DispatchQueue(label: "ai.omniaura.ditto.x-local-auth.revoke")

            for (token, hint) in targets {
                group.enter()
                self.revokeToken(clientId: clientId, token: token, hint: hint) { ok in
                    resultQueue.async {
                        if !ok { allOk = false }
                        group.leave()
                    }
                }
            }

            group.notify(queue: self.stateQueue) {
                // Always delete local Keychain record even if X revoke was unreachable.
                self.deleteKeychainSession()
                var payload: [String: Any] = [
                    "disconnected": true,
                    "revokedRemotely": allOk,
                ]
                if !allOk {
                    payload["revokeErrorCode"] = "revoke_http_failed"
                }
                call.resolve(payload)
            }
        }
    }

    private func cancelActiveSessionLocked() {
        let session = activeAuthSession
        activeAuthSession = nil
        if let session {
            DispatchQueue.main.async {
                session.cancel()
            }
        }
    }

    private func assertAllowedXUrl(_ raw: String) -> URL? {
        guard let url = URL(string: raw),
              url.scheme?.lowercased() == "https",
              let host = url.host?.lowercased(),
              Self.allowedApiHosts.contains(host) else {
            return nil
        }
        return url
    }

    private func exchangeAndStore(
        clientId: String,
        code: String,
        redirectUri: String,
        codeVerifier: String,
        requestedScopes: [String],
        generation: UInt64,
        call: CAPPluginCall
    ) {
        guard let tokenURL = assertAllowedXUrl(Self.tokenEndpoint) else {
            call.reject("Disallowed X API host.", "disallowed_host")
            return
        }
        var request = URLRequest(url: tokenURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Self.formEncoded([
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", redirectUri),
            ("client_id", clientId),
            ("code_verifier", codeVerifier),
        ])

        var taskRef: URLSessionDataTask?
        let task = URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            guard let self else { return }
            self.stateQueue.async {
                if let t = taskRef { self.activeTasks.remove(t) }
                if generation != self.sessionGeneration {
                    call.reject("X sign-in was cancelled.", "cancelled")
                    return
                }
                guard error == nil,
                      let http = response as? HTTPURLResponse,
                      (200..<300).contains(http.statusCode),
                      let data,
                      let tokenRes = try? JSONDecoder().decode(XTokenResponse.self, from: data),
                      let accessToken = tokenRes.access_token, !accessToken.isEmpty else {
                    call.reject("X token exchange failed.", "token_exchange_failed")
                    return
                }

                let refreshToken = tokenRes.refresh_token?.isEmpty == false ? tokenRes.refresh_token : nil
                let tokenType = tokenRes.token_type?.isEmpty == false ? tokenRes.token_type! : "bearer"
                let expiresAtMs: Double? = tokenRes.expires_in.map { Date().timeIntervalSince1970 * 1000.0 + ($0 * 1000.0) }
                let grantedScopes: [String]
                if let scopeStr = tokenRes.scope, !scopeStr.isEmpty {
                    grantedScopes = scopeStr.split(whereSeparator: { $0.isWhitespace }).map(String.init)
                } else {
                    grantedScopes = requestedScopes
                }

                self.fetchUserProfile(accessToken: accessToken, generation: generation) { account in
                    guard generation == self.sessionGeneration else {
                        call.reject("X sign-in was cancelled.", "cancelled")
                        return
                    }
                    guard let account else {
                        call.reject("Failed to read connected X profile.", "profile_fetch_failed")
                        return
                    }
                    let session = StoredSession(
                        accessToken: accessToken,
                        refreshToken: refreshToken,
                        tokenType: tokenType,
                        scopes: grantedScopes,
                        expiresAtMs: expiresAtMs,
                        connectedAt: ISO8601DateFormatter().string(from: Date()),
                        account: account
                    )
                    guard self.writeKeychainSession(session) else {
                        call.reject("Could not store X token in iOS Keychain.", "unavailable")
                        return
                    }
                    call.resolve(self.sanitizedStatusDict(session: session, pendingAuth: false, clientConfigured: true))
                }
            }
        }
        taskRef = task
        activeTasks.insert(task)
        task.resume()
    }

    private func fetchUserProfile(
        accessToken: String,
        generation: UInt64,
        completion: @escaping (StoredAccount?) -> Void
    ) {
        guard let url = assertAllowedXUrl(Self.usersMeEndpoint) else {
            completion(nil)
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        var taskRef: URLSessionDataTask?
        let task = URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            guard let self else { return }
            self.stateQueue.async {
                if let t = taskRef { self.activeTasks.remove(t) }
                guard generation == self.sessionGeneration,
                      error == nil,
                      let http = response as? HTTPURLResponse,
                      (200..<300).contains(http.statusCode),
                      let data,
                      let envelope = try? JSONDecoder().decode(XUsersMeEnvelope.self, from: data),
                      let id = envelope.data?.id, !id.isEmpty,
                      let username = envelope.data?.username, !username.isEmpty else {
                    completion(nil)
                    return
                }
                let name = (envelope.data?.name?.isEmpty == false ? envelope.data?.name : username) ?? username
                completion(StoredAccount(
                    id: id,
                    username: username,
                    name: name,
                    profileImageUrl: envelope.data?.profile_image_url
                ))
            }
        }
        taskRef = task
        activeTasks.insert(task)
        task.resume()
    }

    private func revokeToken(
        clientId: String,
        token: String,
        hint: String,
        completion: @escaping (Bool) -> Void
    ) {
        guard let url = assertAllowedXUrl(Self.revokeEndpoint) else {
            completion(false)
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Self.formEncoded([
            ("token", token),
            ("token_type_hint", hint),
            ("client_id", clientId),
        ])
        let task = URLSession.shared.dataTask(with: request) { _, response, error in
            if error != nil {
                completion(false)
                return
            }
            if let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) {
                completion(true)
            } else {
                completion(false)
            }
        }
        task.resume()
    }

    private func readKeychainSession() -> StoredSession? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.keychainService,
            kSecAttrAccount as String: Self.keychainAccount,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else {
            return nil
        }
        return try? JSONDecoder().decode(StoredSession.self, from: data)
    }

    private func writeKeychainSession(_ session: StoredSession) -> Bool {
        guard let encoded = try? JSONEncoder().encode(session) else {
            return false
        }
        deleteKeychainSession()
        let attrs: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.keychainService,
            kSecAttrAccount as String: Self.keychainAccount,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: encoded,
        ]
        return SecItemAdd(attrs as CFDictionary, nil) == errSecSuccess
    }

    private func deleteKeychainSession() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.keychainService,
            kSecAttrAccount as String: Self.keychainAccount,
        ]
        SecItemDelete(query as CFDictionary)
    }

    /// Returns strictly non-secret metadata to the WebView. Never includes tokens.
    private func sanitizedStatusDict(
        session: StoredSession?,
        pendingAuth: Bool,
        clientConfigured: Bool
    ) -> [String: Any] {
        guard let session else {
            return [
                "connected": false,
                "vaultAvailable": true,
                "storageBackend": "ios_keychain",
                "pendingAuth": pendingAuth,
                "clientConfigured": clientConfigured,
                "account": NSNull(),
                "scopes": [],
                "connectedAt": NSNull(),
                "expiresAtMs": NSNull(),
                "canRefresh": false,
            ]
        }
        var accountDict: [String: Any] = [
            "id": session.account.id,
            "username": session.account.username,
            "name": session.account.name,
        ]
        if let avatar = session.account.profileImageUrl {
            accountDict["profileImageUrl"] = avatar
        }
        return [
            "connected": true,
            "vaultAvailable": true,
            "storageBackend": "ios_keychain",
            "pendingAuth": pendingAuth,
            "clientConfigured": clientConfigured,
            "account": accountDict,
            "scopes": session.scopes,
            "connectedAt": session.connectedAt,
            "expiresAtMs": session.expiresAtMs ?? NSNull(),
            "canRefresh": session.refreshToken != nil,
        ]
    }

    private static func randomBase64Url(byteCount: Int) -> String? {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        let status = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        guard status == errSecSuccess else { return nil }
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func sha256Base64Url(_ input: String) -> String {
        let digest = SHA256.hash(data: Data(input.utf8))
        return Data(digest).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func formEncoded(_ pairs: [(String, String)]) -> Data? {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "+&=?/")
        let encoded = pairs.map { key, value in
            let k = key.addingPercentEncoding(withAllowedCharacters: allowed) ?? key
            let v = value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
            return "\(k)=\(v)"
        }.joined(separator: "&")
        return encoded.data(using: .utf8)
    }
}
