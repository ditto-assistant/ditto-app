import Foundation
import Security

// Tiny macOS Secure Enclave P-256 device-key helper for Ditto Desktop (DITTO-3254).
// Build on macOS with: swiftc -O main.swift -o ditto-device-key
// Commands:
//   probe            -> {"supported": true|false}
//   ensure <tag>     -> {"keyAlg":"p256","publicKey":"<b64-65B-x962>","storage":"secure_enclave"}
//   sign <tag>       -> reads Ditto host auth challenge on stdin,
//                       prints {"signature":"<b64-der>"}
//   delete <tag>     -> {"deleted": true}

let tagPrefix = "ai.omniaura.ditto.device-key."

func emitJSON(_ dict: [String: Any]) -> Never {
    if let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
       let text = String(data: data, encoding: .utf8) {
        print(text)
    }
    exit(0)
}

func fail(_ code: String, _ message: String) -> Never {
    if let data = try? JSONSerialization.data(withJSONObject: ["error": code, "message": message], options: []),
       let text = String(data: data, encoding: .utf8) {
        fputs(text + "\n", stderr)
    }
    exit(1)
}

func fullTag(_ raw: String) -> Data {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "._-"))
    if raw.isEmpty || raw.count > 128 || raw.unicodeScalars.contains(where: { !allowed.contains($0) }) {
        fail("invalid_tag", "Invalid key tag")
    }
    return Data((tagPrefix + raw).utf8)
}

func lookupKey(_ tag: Data) -> SecKey? {
    let query: [String: Any] = [
        kSecClass as String: kSecClassKey,
        kSecAttrApplicationTag as String: tag,
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecReturnRef as String: true,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecSuccess, let ref = item {
        return (ref as! SecKey)
    }
    return nil
}

func createSEKey(_ tag: Data) -> SecKey {
    var accessError: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
        kCFAllocatorDefault,
        kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        .privateKeyUsage,
        &accessError
    ) else {
        fail("access_control_failed", accessError?.takeRetainedValue().localizedDescription ?? "Failed to create access control")
    }

    let attributes: [String: Any] = [
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeySizeInBits as String: 256,
        kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecPrivateKeyAttrs as String: [
            kSecAttrIsPermanent as String: true,
            kSecAttrApplicationTag as String: tag,
            kSecAttrAccessControl as String: access,
        ],
    ]

    var err: Unmanaged<CFError>?
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &err) else {
        let cfErr = err?.takeRetainedValue()
        let msg = cfErr?.localizedDescription ?? "Secure Enclave key generation unavailable"
        fail("secure_enclave_unavailable", msg)
    }
    return key
}

func exportPublicKey(_ privateKey: SecKey) -> String {
    guard let pubKey = SecKeyCopyPublicKey(privateKey) else {
        fail("public_key_failed", "Could not derive public key")
    }
    var err: Unmanaged<CFError>?
    guard let raw = SecKeyCopyExternalRepresentation(pubKey, &err) as Data? else {
        fail("public_key_failed", err?.takeRetainedValue().localizedDescription ?? "Could not export public key")
    }
    guard raw.count == 65 && raw.first == 0x04 else {
        fail("public_key_failed", "Unexpected P-256 public key representation")
    }
    return raw.base64EncodedString()
}

func deleteKey(_ tag: Data) {
    let query: [String: Any] = [
        kSecClass as String: kSecClassKey,
        kSecAttrApplicationTag as String: tag,
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
    ]
    _ = SecItemDelete(query as CFDictionary)
}

let args = CommandLine.arguments
guard args.count >= 2 else {
    fail("usage", "Expected command: probe | ensure <tag> | sign <tag> | delete <tag>")
}

switch args[1] {
case "probe":
    let probeTag = fullTag("probe-\(UUID().uuidString)")
    var accessError: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
        kCFAllocatorDefault,
        kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        .privateKeyUsage,
        &accessError
    ) else {
        emitJSON(["supported": false])
    }
    let attributes: [String: Any] = [
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeySizeInBits as String: 256,
        kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecPrivateKeyAttrs as String: [
            kSecAttrIsPermanent as String: true,
            kSecAttrApplicationTag as String: probeTag,
            kSecAttrAccessControl as String: access,
        ],
    ]
    var err: Unmanaged<CFError>?
    let ok = SecKeyCreateRandomKey(attributes as CFDictionary, &err) != nil
    if ok {
        deleteKey(probeTag)
    }
    emitJSON(["supported": ok])

case "ensure":
    guard args.count == 3 else { fail("usage", "ensure requires <tag>") }
    let tag = fullTag(args[2])
    let key = lookupKey(tag) ?? createSEKey(tag)
    let pubB64 = exportPublicKey(key)
    emitJSON([
        "keyAlg": "p256",
        "publicKey": pubB64,
        "storage": "secure_enclave",
    ])

case "sign":
    guard args.count == 3 else { fail("usage", "sign requires <tag>") }
    let tag = fullTag(args[2])
    guard let key = lookupKey(tag) else {
        fail("key_missing", "Device key not found in Secure Enclave")
    }
    let challengePattern = #"(?i)^ditto-host-auth-v1\nhost:[0-9a-f-]{36}\nnonce:[A-Za-z0-9_-]{16,128}\npurpose:(?:hostbridge|desktop_egress|desktop_computer)\nts:\d{10,12}$"#
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard input.count > 0 && input.count <= 512,
          let text = String(data: input, encoding: .utf8),
          let match = text.range(of: challengePattern, options: .regularExpression),
          match == (text.startIndex..<text.endIndex) else {
        fail("invalid_challenge", "Refusing to sign non-Ditto host challenge")
    }
    var err: Unmanaged<CFError>?
    guard let sig = SecKeyCreateSignature(
        key,
        .ecdsaSignatureMessageX962SHA256,
        input as CFData,
        &err
    ) as Data? else {
        fail("sign_failed", err?.takeRetainedValue().localizedDescription ?? "Signature failed")
    }
    emitJSON(["signature": sig.base64EncodedString()])

case "delete":
    guard args.count == 3 else { fail("usage", "delete requires <tag>") }
    deleteKey(fullTag(args[2]))
    emitJSON(["deleted": true])

default:
    fail("usage", "Unknown command")
}
