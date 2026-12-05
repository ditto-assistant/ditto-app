import Darwin
import Foundation

/// Fail-closed SSRF, DNS-rebinding, port-allowlist, relay-URL, and per-host
/// rate-limit policy for the iOS foreground mobile egress tunnel.
///
/// Parity with desktop/runtime/src/egress-policy.cjs and backend
/// pkg/services/desktopegress/protocol.go.
public enum DittoEgressPolicy {
    public static let defaultAllowedPorts: Set<Int> = [80, 443]
    public static let defaultConnectTimeoutSeconds: TimeInterval = 10.0
    public static let defaultMaxOpensPerHost = 30
    public static let defaultHostRateWindowMs: Int64 = 10_000
    public static let maxHostRateKeys = 256

    private static let blockedHostnames: Set<String> = [
        "localhost",
        "localhost.localdomain",
        "metadata",
        "metadata.google.internal",
        "instance-data",
    ]

    private static let blockedSuffixes: [String] = [
        ".localhost",
        ".local",
        ".internal",
        ".home.arpa",
        ".lan",
        ".localdomain",
    ]

    public struct PolicyError: Error {
        public let code: String
        public let message: String

        public init(code: String, message: String) {
            self.code = code
            self.message = message
        }
    }

    public struct ValidatedTarget {
        public let host: String
        public let port: Int
    }

    public struct ResolvedAddress {
        public let ip: String
        public let isIPv6: Bool
    }

    public static func validateRelayURL(_ base: String, allowLocal: Bool = false) throws -> URL {
        let trimmed = base.trimmingCharacters(in: .whitespacesAndNewlines)
        guard
            !trimmed.isEmpty,
            var comps = URLComponents(string: trimmed),
            let scheme = comps.scheme?.lowercased(),
            let host = comps.host?.lowercased()
        else {
            throw PolicyError(code: "invalid", message: "Unsupported Ditto API.")
        }

        let trusted = scheme == "https" && isTrustedApiHost(host)
        let local = allowLocal && scheme == "http" && (host == "127.0.0.1" || host == "localhost")

        if
            (!trusted && !local) ||
            comps.user != nil ||
            comps.password != nil ||
            comps.query != nil ||
            comps.fragment != nil ||
            (trusted && comps.port != nil)
        {
            throw PolicyError(code: "invalid", message: "Unsupported Ditto API.")
        }

        comps.scheme = scheme == "https" ? "wss" : "ws"
        comps.path = "/api/v5/desktop/egress/ws"
        guard let finalURL = comps.url else {
            throw PolicyError(code: "invalid", message: "Unsupported Ditto API.")
        }
        return finalURL
    }

    private static func isTrustedApiHost(_ host: String) -> Bool {
        if host == "api.heyditto.ai" || host == "staging-api.heyditto.ai" {
            return true
        }
        guard host.hasSuffix("-api.heyditto.ai") else { return false }
        let prefix = String(host.dropLast("-api.heyditto.ai".count))
        for tag in ["pr-", "be-", "br-"] where prefix.hasPrefix(tag) {
            let digits = prefix.dropFirst(tag.count)
            return !digits.isEmpty && digits.allSatisfy { $0.isASCII && $0.isNumber }
        }
        return false
    }

    public static func validateTarget(
        host rawHost: String,
        port: Int,
        allowedPorts: Set<Int> = defaultAllowedPorts
    ) throws -> ValidatedTarget {
        guard allowedPorts.contains(port) else {
            throw PolicyError(
                code: "blocked_port",
                message: "Destination port \(port) is not allowed."
            )
        }

        var clean = rawHost.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.hasPrefix("[") && clean.hasSuffix("]") && clean.count > 2 {
            clean = String(clean.dropFirst().dropLast())
        }
        while clean.hasSuffix(".") {
            clean.removeLast()
        }
        guard !clean.isEmpty, clean.utf8.count <= 253, !hasInvalidHostChar(clean) else {
            throw PolicyError(code: "invalid", message: "Destination host is invalid.")
        }

        let lower = clean.lowercased()
        if blockedHostnames.contains(lower) || blockedSuffixes.contains(where: { lower.hasSuffix($0) }) {
            throw PolicyError(code: "blocked_ip", message: "Local and internal hostnames are blocked.")
        }

        if let literal = parseIPLiteral(clean) {
            if isBlockedIPBytes(literal) {
                throw PolicyError(
                    code: "blocked_ip",
                    message: "Non-public destination IP address is blocked."
                )
            }
        }
        return ValidatedTarget(host: clean, port: port)
    }

    public static func isBlockedIP(_ rawIP: String) -> Bool {
        var trimmed = rawIP.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("[") && trimmed.hasSuffix("]") && trimmed.count > 2 {
            trimmed = String(trimmed.dropFirst().dropLast())
        }
        if trimmed.isEmpty || trimmed.contains("%") {
            return true
        }
        guard let bytes = parseIPLiteral(trimmed) else {
            return true
        }
        return isBlockedIPBytes(bytes)
    }

    public static func isBlockedIPv4Bytes(_ b: [UInt8]) -> Bool {
        guard b.count == 4 else { return true }
        let a = b[0]
        let x = b[1]
        let c = b[2]
        if a == 0 { return true } // 0.0.0.0/8
        if a == 10 { return true } // 10.0.0.0/8 (RFC1918)
        if a == 100 && x >= 64 && x <= 127 { return true } // 100.64.0.0/10 (CGNAT / Tailscale)
        if a == 127 { return true } // 127.0.0.0/8 (loopback)
        if a == 169 && x == 254 { return true } // 169.254.0.0/16 (link-local & cloud metadata)
        if a == 172 && x >= 16 && x <= 31 { return true } // 172.16.0.0/12 (RFC1918)
        if a == 192 && x == 0 && c == 0 { return true } // 192.0.0.0/24
        if a == 192 && x == 0 && c == 2 { return true } // 192.0.2.0/24
        if a == 192 && x == 88 && c == 99 { return true } // 192.88.99.0/24
        if a == 192 && x == 168 { return true } // 192.168.0.0/16 (RFC1918)
        if a == 198 && (x == 18 || x == 19) { return true } // 198.18.0.0/15
        if a == 198 && x == 51 && c == 100 { return true } // 198.51.100.0/24
        if a == 203 && x == 0 && c == 113 { return true } // 203.0.113.0/24
        if a >= 224 { return true } // multicast + reserved + broadcast
        return false
    }

    public static func isBlockedIPBytes(_ b: [UInt8]) -> Bool {
        if b.count == 4 {
            return isBlockedIPv4Bytes(b)
        }
        guard b.count == 16 else { return true }

        var g = [UInt16](repeating: 0, count: 8)
        for i in 0..<8 {
            g[i] = (UInt16(b[i * 2]) << 8) | UInt16(b[i * 2 + 1])
        }

        let first6Zero = g[0] == 0 && g[1] == 0 && g[2] == 0 && g[3] == 0 && g[4] == 0 && g[5] == 0
        // ::/128, ::1/128, and ::/96 (IPv4-compatible)
        if first6Zero {
            if g[6] == 0 && (g[7] == 0 || g[7] == 1) { return true }
            return isBlockedIPv4Bytes([b[12], b[13], b[14], b[15]])
        }
        // ::ffff:0:0/96 (IPv4-mapped)
        if g[0] == 0 && g[1] == 0 && g[2] == 0 && g[3] == 0 && g[4] == 0 && g[5] == 0xffff {
            return isBlockedIPv4Bytes([b[12], b[13], b[14], b[15]])
        }
        // ::ffff:0:0:0/96 (IPv4-translated)
        if g[0] == 0 && g[1] == 0 && g[2] == 0 && g[3] == 0 && g[4] == 0xffff && g[5] == 0 {
            return isBlockedIPv4Bytes([b[12], b[13], b[14], b[15]])
        }
        // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
        if g[0] == 0x0064 && g[1] == 0xff9b { return true }
        // 100::/64 (discard-only)
        if g[0] == 0x0100 && g[1] == 0 && g[2] == 0 && g[3] == 0 { return true }
        // 2001::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:db8::/32 (documentation)
        if g[0] == 0x2001 && (g[1] == 0 || (g[1] == 0x0002 && g[2] == 0) || g[1] == 0x0db8) {
            return true
        }
        // 2002::/16 (6to4)
        if g[0] == 0x2002 { return true }
        // fc00::/7 (ULA)
        if (g[0] & 0xfe00) == 0xfc00 { return true }
        // fe80::/10 (link-local) and fec0::/10 (deprecated site-local)
        if (g[0] & 0xffc0) == 0xfe80 { return true }
        if (g[0] & 0xffc0) == 0xfec0 { return true }
        // ff00::/8 (multicast)
        if (g[0] & 0xff00) == 0xff00 { return true }

        return false
    }

    /// Resolves DNS once via getaddrinfo, rejects if ANY returned A/AAAA record
    /// is non-public (defending against mixed public+private DNS rebinding),
    /// and returns a validated IP literal (preferring IPv4 first).
    public static func resolveAndValidate(
        host rawHost: String,
        port: Int,
        resolver: ((String) throws -> [ResolvedAddress])? = nil
    ) throws -> ResolvedAddress {
        let target = try validateTarget(host: rawHost, port: port)
        if let literal = parseIPLiteral(target.host) {
            if isBlockedIPBytes(literal) {
                throw PolicyError(
                    code: "blocked_ip",
                    message: "Non-public destination IP address is blocked."
                )
            }
            return ResolvedAddress(ip: target.host, isIPv6: literal.count == 16)
        }

        let resolved: [ResolvedAddress]
        if let customResolver = resolver {
            resolved = try customResolver(target.host)
        } else {
            resolved = try systemResolve(target.host)
        }

        guard !resolved.isEmpty else {
            throw PolicyError(code: "connect_failed", message: "DNS resolution returned no addresses.")
        }

        var firstV4: ResolvedAddress?
        var firstV6: ResolvedAddress?
        for entry in resolved {
            if isBlockedIP(entry.ip) {
                throw PolicyError(
                    code: "blocked_ip",
                    message: "Resolved destination IP is in a blocked private or local range."
                )
            }
            if !entry.isIPv6 && firstV4 == nil {
                firstV4 = entry
            } else if entry.isIPv6 && firstV6 == nil {
                firstV6 = entry
            }
        }
        guard let chosen = firstV4 ?? firstV6 else {
            throw PolicyError(code: "blocked_ip", message: "No allowed public IP address available.")
        }
        return chosen
    }

    private static func systemResolve(_ host: String) throws -> [ResolvedAddress] {
        var hints = addrinfo(
            ai_flags: AI_ADDRCONFIG,
            ai_family: AF_UNSPEC,
            ai_socktype: SOCK_STREAM,
            ai_protocol: IPPROTO_TCP,
            ai_addrlen: 0,
            ai_canonname: nil,
            ai_addr: nil,
            ai_next: nil
        )
        var result: UnsafeMutablePointer<addrinfo>?
        let status = getaddrinfo(host, nil, &hints, &result)
        guard status == 0, let head = result else {
            throw PolicyError(code: "connect_failed", message: "DNS resolution failed.")
        }
        defer { freeaddrinfo(head) }

        var addresses: [ResolvedAddress] = []
        var cursor: UnsafeMutablePointer<addrinfo>? = head
        while let current = cursor {
            let info = current.pointee
            if let sa = info.ai_addr {
                if info.ai_family == AF_INET {
                    var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
                    var addr = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
                        $0.pointee.sin_addr
                    }
                    if inet_ntop(AF_INET, &addr, &buf, socklen_t(INET_ADDRSTRLEN)) != nil {
                        addresses.append(ResolvedAddress(ip: String(cString: buf), isIPv6: false))
                    }
                } else if info.ai_family == AF_INET6 {
                    var buf = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
                    var sin6 = sa.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) {
                        $0.pointee
                    }
                    if sin6.sin6_scope_id != 0 {
                        // Scoped link-local IPv6 -> force fail-closed rejection.
                        addresses.append(ResolvedAddress(ip: "fe80::1%scoped", isIPv6: true))
                    } else if inet_ntop(AF_INET6, &sin6.sin6_addr, &buf, socklen_t(INET6_ADDRSTRLEN)) != nil {
                        addresses.append(ResolvedAddress(ip: String(cString: buf), isIPv6: true))
                    }
                }
            }
            cursor = info.ai_next
        }
        return addresses
    }

    private static func hasInvalidHostChar(_ str: String) -> Bool {
        for scalar in str.unicodeScalars {
            let v = scalar.value
            if v <= 0x20 || v >= 0x7f { return true }
            if scalar == "/" || scalar == "\\" || scalar == "@" || scalar == "?" || scalar == "#" || scalar == "%" {
                return true
            }
        }
        return false
    }

    private static func parseIPLiteral(_ raw: String) -> [UInt8]? {
        guard !raw.isEmpty, !raw.contains("%") else { return nil }
        var addr4 = in_addr()
        if inet_pton(AF_INET, raw, &addr4) == 1 {
            return withUnsafeBytes(of: &addr4) { Array($0) }
        }
        var addr6 = in6_addr()
        if inet_pton(AF_INET6, raw, &addr6) == 1 {
            return withUnsafeBytes(of: &addr6) { Array($0) }
        }
        return nil
    }

    /// Sliding-window per-host open rate limiter (30 opens / 10s, max 256 keys).
    public final class HostRateLimiter {
        private let maxOpens: Int
        private let windowMs: Int64
        private var buckets: [String: [Int64]] = [:]
        private var insertionOrder: [String] = []

        public init(
            maxOpens: Int = DittoEgressPolicy.defaultMaxOpensPerHost,
            windowMs: Int64 = DittoEgressPolicy.defaultHostRateWindowMs
        ) {
            self.maxOpens = maxOpens
            self.windowMs = windowMs
        }

        public func allow(host rawHost: String, nowMs: Int64) -> Bool {
            guard maxOpens > 0, windowMs > 0 else { return true }
            let host = rawHost.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !host.isEmpty else { return false }

            let cutoff = nowMs - windowMs
            if buckets[host] == nil && buckets.count >= DittoEgressPolicy.maxHostRateKeys {
                for key in insertionOrder {
                    if let list = buckets[key], list.isEmpty || (list.last ?? 0) <= cutoff {
                        buckets.removeValue(forKey: key)
                    }
                }
                insertionOrder.removeAll { buckets[$0] == nil }
                if buckets.count >= DittoEgressPolicy.maxHostRateKeys, let oldest = insertionOrder.first {
                    buckets.removeValue(forKey: oldest)
                    insertionOrder.removeFirst()
                }
            }

            let prev = buckets[host] ?? []
            var kept = prev.filter { $0 > cutoff }
            if kept.count >= maxOpens {
                buckets[host] = kept
                return false
            }
            if buckets[host] == nil {
                insertionOrder.append(host)
            }
            kept.append(nowMs)
            buckets[host] = kept
            return true
        }

        public func clear() {
            buckets.removeAll()
            insertionOrder.removeAll()
        }
    }
}
