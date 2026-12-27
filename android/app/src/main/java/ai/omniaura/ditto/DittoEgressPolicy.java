package ai.omniaura.ditto;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.URI;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

/**
 * Fail-closed SSRF, DNS-rebinding, port-allowlist, relay-URL, and per-host
 * rate-limit policy for the Android mobile egress tunnel.
 *
 * Parity with desktop/runtime/src/egress-policy.cjs and backend
 * pkg/services/desktopegress/protocol.go.
 */
public final class DittoEgressPolicy {

    public static final int DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
    public static final int DEFAULT_DNS_TIMEOUT_MS = 5_000;
    public static final int DEFAULT_MAX_OPENS_PER_HOST = 30;
    public static final long DEFAULT_HOST_RATE_WINDOW_MS = 10_000L;
    public static final int MAX_HOST_RATE_KEYS = 256;

    private static final Set<Integer> ALLOWED_PORTS = new HashSet<>(Arrays.asList(80, 443));

    private static final Set<String> BLOCKED_HOSTNAMES = new HashSet<>(
        Arrays.asList(
            "localhost",
            "localhost.localdomain",
            "metadata",
            "metadata.google.internal",
            "instance-data"
        )
    );

    private static final String[] BLOCKED_SUFFIXES = new String[] {
        ".localhost",
        ".local",
        ".internal",
        ".home.arpa",
        ".lan",
        ".localdomain",
    };

    private static final Pattern TRUSTED_API_HOST = Pattern.compile(
        "^(?:api|staging-api|(?:pr|be|br)-\\d+-api)\\.heyditto\\.ai$"
    );

    private static final ExecutorService DNS_EXECUTOR = new ThreadPoolExecutor(
        0,
        32,
        60L,
        TimeUnit.SECONDS,
        new SynchronousQueue<>(),
        r -> {
            Thread t = new Thread(r, "ditto-egress-dns");
            t.setDaemon(true);
            return t;
        },
        new ThreadPoolExecutor.AbortPolicy()
    );

    private DittoEgressPolicy() {}

    public static final class PolicyException extends Exception {
        public final String code;

        public PolicyException(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    public static final class ValidatedTarget {
        public final String host;
        public final int port;

        public ValidatedTarget(String host, int port) {
            this.host = host;
            this.port = port;
        }
    }

    public interface DnsResolver {
        InetAddress[] resolveAll(String host) throws Exception;
    }

    public interface OwnAddresses {
        List<InetAddress> read() throws Exception;
    }

    public static URI validateRelayUri(String base, boolean allowLocal) throws PolicyException {
        if (base == null || base.trim().isEmpty()) {
            throw new PolicyException("invalid", "Unsupported Ditto API.");
        }
        final URI parsed;
        try {
            parsed = new URI(base.trim());
        } catch (Exception e) {
            throw new PolicyException("invalid", "Unsupported Ditto API.");
        }
        String scheme = parsed.getScheme() == null ? "" : parsed.getScheme().toLowerCase(Locale.ROOT);
        String host = parsed.getHost() == null ? "" : parsed.getHost().toLowerCase(Locale.ROOT);
        boolean trusted = "https".equals(scheme) && TRUSTED_API_HOST.matcher(host).matches();
        boolean local =
            allowLocal &&
            "http".equals(scheme) &&
            ("127.0.0.1".equals(host) || "localhost".equals(host));

        if (
            (!trusted && !local) ||
            parsed.getUserInfo() != null ||
            parsed.getRawQuery() != null ||
            parsed.getRawFragment() != null ||
            (trusted && parsed.getPort() != -1)
        ) {
            throw new PolicyException("invalid", "Unsupported Ditto API.");
        }
        String wsScheme = "https".equals(scheme) ? "wss" : "ws";
        try {
            return new URI(
                wsScheme,
                null,
                host,
                parsed.getPort(),
                "/api/v5/desktop/egress/ws",
                null,
                null
            );
        } catch (Exception e) {
            throw new PolicyException("invalid", "Unsupported Ditto API.");
        }
    }

    public static boolean isAllowedPort(int port) {
        return ALLOWED_PORTS.contains(port);
    }

    public static ValidatedTarget validateTarget(String rawHost, int port) throws PolicyException {
        if (!isAllowedPort(port)) {
            throw new PolicyException("blocked_port", "Destination port " + port + " is not allowed.");
        }
        if (rawHost == null) {
            throw new PolicyException("invalid", "Destination host is required.");
        }
        String clean = rawHost.trim();
        if (clean.startsWith("[") && clean.endsWith("]") && clean.length() > 2) {
            clean = clean.substring(1, clean.length() - 1);
        }
        while (clean.endsWith(".")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        if (clean.isEmpty() || clean.length() > 253 || hasInvalidHostChar(clean)) {
            throw new PolicyException("invalid", "Destination host is invalid.");
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        if (BLOCKED_HOSTNAMES.contains(lower)) {
            throw new PolicyException("blocked_ip", "Local and internal hostnames are blocked.");
        }
        for (String suffix : BLOCKED_SUFFIXES) {
            if (lower.endsWith(suffix)) {
                throw new PolicyException("blocked_ip", "Local and internal hostnames are blocked.");
            }
        }
        byte[] literal = parseIpLiteralBytes(clean);
        if (literal != null && isBlockedIpBytes(literal)) {
            throw new PolicyException("blocked_ip", "Non-public destination IP address is blocked.");
        }
        return new ValidatedTarget(clean, port);
    }

    public static boolean isBlockedIpString(String rawIp) {
        if (rawIp == null) return true;
        String trimmed = rawIp.trim();
        if (trimmed.startsWith("[") && trimmed.endsWith("]") && trimmed.length() > 2) {
            trimmed = trimmed.substring(1, trimmed.length() - 1);
        }
        if (trimmed.isEmpty() || trimmed.indexOf('%') >= 0) return true;
        byte[] bytes = parseIpLiteralBytes(trimmed);
        return bytes == null || isBlockedIpBytes(bytes);
    }

    public static boolean isBlockedAddress(InetAddress address) {
        if (address == null) return true;
        if (address instanceof Inet6Address) {
            Inet6Address v6 = (Inet6Address) address;
            if (v6.getScopeId() != 0 || v6.getScopedInterface() != null) {
                return true;
            }
        }
        return isBlockedIpBytes(address.getAddress());
    }

    public static boolean isBlockedIpv4Bytes(byte[] b) {
        if (b == null || b.length != 4) return true;
        int a = b[0] & 0xff;
        int x = b[1] & 0xff;
        int c = b[2] & 0xff;
        if (a == 0) return true; // 0.0.0.0/8
        if (a == 10) return true; // 10.0.0.0/8 (RFC1918)
        if (a == 100 && x >= 64 && x <= 127) return true; // 100.64.0.0/10 (CGNAT / Tailscale)
        if (a == 127) return true; // 127.0.0.0/8 (loopback)
        if (a == 169 && x == 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
        if (a == 172 && x >= 16 && x <= 31) return true; // 172.16.0.0/12 (RFC1918)
        if (a == 192 && x == 0 && c == 0) return true; // 192.0.0.0/24
        if (a == 192 && x == 0 && c == 2) return true; // 192.0.2.0/24
        if (a == 192 && x == 88 && c == 99) return true; // 192.88.99.0/24
        if (a == 192 && x == 168) return true; // 192.168.0.0/16 (RFC1918)
        if (a == 198 && (x == 18 || x == 19)) return true; // 198.18.0.0/15
        if (a == 198 && x == 51 && c == 100) return true; // 198.51.100.0/24
        if (a == 203 && x == 0 && c == 113) return true; // 203.0.113.0/24
        if (a >= 224) return true; // 224.0.0.0/4 multicast + reserved + broadcast
        return false;
    }

    public static boolean isBlockedIpBytes(byte[] b) {
        if (b == null) return true;
        if (b.length == 4) {
            return isBlockedIpv4Bytes(b);
        }
        if (b.length != 16) {
            return true;
        }
        int[] g = new int[8];
        for (int i = 0; i < 8; i++) {
            g[i] = ((b[i * 2] & 0xff) << 8) | (b[i * 2 + 1] & 0xff);
        }

        boolean first6Zero =
            g[0] == 0 && g[1] == 0 && g[2] == 0 && g[3] == 0 && g[4] == 0 && g[5] == 0;
        // ::/128, ::1/128, and ::/96 (IPv4-compatible)
        if (first6Zero) {
            if (g[6] == 0 && (g[7] == 0 || g[7] == 1)) return true;
            return isBlockedIpv4Bytes(new byte[] { b[12], b[13], b[14], b[15] });
        }
        // ::ffff:0:0/96 (IPv4-mapped)
        if (
            g[0] == 0 && g[1] == 0 && g[2] == 0 && g[3] == 0 && g[4] == 0 && g[5] == 0xffff
        ) {
            return isBlockedIpv4Bytes(new byte[] { b[12], b[13], b[14], b[15] });
        }
        // ::ffff:0:0:0/96 (IPv4-translated)
        if (
            g[0] == 0 && g[1] == 0 && g[2] == 0 && g[3] == 0 && g[4] == 0xffff && g[5] == 0
        ) {
            return isBlockedIpv4Bytes(new byte[] { b[12], b[13], b[14], b[15] });
        }
        // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
        if (g[0] == 0x0064 && g[1] == 0xff9b) return true;
        // 100::/64 (discard-only)
        if (g[0] == 0x0100 && g[1] == 0 && g[2] == 0 && g[3] == 0) return true;
        // 2001::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:db8::/32 (documentation)
        if (
            g[0] == 0x2001 &&
            (g[1] == 0 || (g[1] == 0x0002 && g[2] == 0) || g[1] == 0x0db8)
        ) {
            return true;
        }
        // 2002::/16 (6to4)
        if (g[0] == 0x2002) return true;
        // fc00::/7 (ULA)
        if ((g[0] & 0xfe00) == 0xfc00) return true;
        // fe80::/10 (link-local) and fec0::/10 (deprecated site-local)
        if ((g[0] & 0xffc0) == 0xfe80) return true;
        if ((g[0] & 0xffc0) == 0xfec0) return true;
        // ff00::/8 (multicast)
        if ((g[0] & 0xff00) == 0xff00) return true;

        return false;
    }

    private static List<InetAddress> readOwnAddresses() throws IOException {
        List<InetAddress> own = new ArrayList<>();
        for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            own.addAll(Collections.list(network.getInetAddresses()));
        }
        return own;
    }

    /**
     * Matches this device's own addresses, public ones included. A page can
     * point its hostname at them to reach services on this device or, over
     * IPv6, on its local network, which shares the interface's /64 prefix.
     */
    static boolean isOnOwnNetwork(InetAddress address, List<InetAddress> ownAddresses) {
        byte[] candidate = address.getAddress();
        int compared = candidate.length == 16 ? 8 : 4;
        for (InetAddress own : ownAddresses) {
            byte[] mine = own.getAddress();
            if (
                mine.length == candidate.length &&
                Arrays.equals(Arrays.copyOf(mine, compared), Arrays.copyOf(candidate, compared))
            ) {
                return true;
            }
        }
        return false;
    }

    /**
     * Resolves DNS once, rejects the entire dial if ANY resolved record is
     * non-public or belongs to this device's own network, dials the validated
     * IP literal directly, and re-checks the connected peer address before
     * returning the socket.
     */
    public static Socket safeDial(String host, int port) throws PolicyException {
        return safeDial(
            host,
            port,
            InetAddress::getAllByName,
            DittoEgressPolicy::readOwnAddresses,
            DEFAULT_CONNECT_TIMEOUT_MS,
            DEFAULT_DNS_TIMEOUT_MS
        );
    }

    public static Socket safeDial(
        String host,
        int port,
        DnsResolver resolver,
        OwnAddresses ownAddresses,
        int connectTimeoutMs,
        int dnsTimeoutMs
    ) throws PolicyException {
        ValidatedTarget target = validateTarget(host, port);
        // Read on every dial because the addresses change with the network.
        final List<InetAddress> own;
        try {
            own = ownAddresses.read();
        } catch (Exception e) {
            throw new PolicyException("connect_failed", "Could not read this device's addresses.");
        }
        InetAddress chosen;

        byte[] literal = parseIpLiteralBytes(target.host);
        if (literal != null) {
            try {
                chosen = InetAddress.getByAddress(literal);
            } catch (Exception e) {
                throw new PolicyException("blocked_ip", "Non-public destination IP address is blocked.");
            }
            if (isBlockedAddress(chosen) || isOnOwnNetwork(chosen, own)) {
                throw new PolicyException("blocked_ip", "Non-public destination IP address is blocked.");
            }
        } else {
            InetAddress[] resolved = resolveWithTimeout(target.host, resolver, dnsTimeoutMs);
            if (resolved == null || resolved.length == 0) {
                throw new PolicyException("connect_failed", "DNS resolution returned no addresses.");
            }
            InetAddress firstV4 = null;
            InetAddress firstV6 = null;
            for (InetAddress addr : resolved) {
                if (addr == null || isBlockedAddress(addr) || isOnOwnNetwork(addr, own)) {
                    throw new PolicyException(
                        "blocked_ip",
                        "Resolved destination IP is in a blocked private or local range."
                    );
                }
                if (addr instanceof Inet4Address && firstV4 == null) {
                    firstV4 = addr;
                } else if (addr instanceof Inet6Address && firstV6 == null) {
                    firstV6 = addr;
                }
            }
            chosen = firstV4 != null ? firstV4 : firstV6;
            if (chosen == null || isBlockedAddress(chosen) || isOnOwnNetwork(chosen, own)) {
                throw new PolicyException("blocked_ip", "No allowed public IP address available.");
            }
        }

        Socket socket = new Socket();
        try {
            socket.setTcpNoDelay(true);
            socket.connect(new InetSocketAddress(chosen, target.port), connectTimeoutMs);
            InetAddress remote = socket.getInetAddress();
            if (remote == null || isBlockedAddress(remote) || isOnOwnNetwork(remote, own)) {
                closeQuietly(socket);
                throw new PolicyException("blocked_ip", "Connected remote address is blocked.");
            }
            return socket;
        } catch (PolicyException pe) {
            closeQuietly(socket);
            throw pe;
        } catch (java.net.SocketTimeoutException ste) {
            closeQuietly(socket);
            throw new PolicyException("timeout", "Outbound connection timed out.");
        } catch (IOException ioe) {
            closeQuietly(socket);
            throw new PolicyException("connect_failed", "Could not connect to destination.");
        }
    }

    private static InetAddress[] resolveWithTimeout(
        String host,
        DnsResolver resolver,
        int dnsTimeoutMs
    ) throws PolicyException {
        Callable<InetAddress[]> task = () -> resolver.resolveAll(host);
        final Future<InetAddress[]> future;
        try {
            future = DNS_EXECUTOR.submit(task);
        } catch (RejectedExecutionException ree) {
            throw new PolicyException("connect_failed", "DNS resolver capacity saturated.");
        }
        try {
            return future.get(dnsTimeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException te) {
            future.cancel(true);
            throw new PolicyException("timeout", "DNS resolution timed out.");
        } catch (ExecutionException ee) {
            throw new PolicyException("connect_failed", "DNS resolution failed.");
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            future.cancel(true);
            throw new PolicyException("connect_failed", "DNS resolution interrupted.");
        }
    }

    private static void closeQuietly(Socket s) {
        if (s != null) {
            try {
                s.close();
            } catch (IOException ignored) {
                // Best-effort close.
            }
        }
    }

    private static boolean hasInvalidHostChar(String str) {
        for (int i = 0; i < str.length(); i++) {
            char ch = str.charAt(i);
            if (ch <= 0x20 || ch >= 0x7f) return true;
            if (ch == '/' || ch == '\\' || ch == '@' || ch == '?' || ch == '#' || ch == '%') {
                return true;
            }
        }
        return false;
    }

    /**
     * Parses a strict IPv4 or IPv6 literal without invoking DNS. Returns null
     * if the string is a hostname (not an IP literal).
     */
    static byte[] parseIpLiteralBytes(String raw) {
        if (raw == null || raw.isEmpty() || raw.indexOf('%') >= 0) return null;
        byte[] v4 = parseIpv4Strict(raw);
        if (v4 != null) return v4;
        if (raw.indexOf(':') >= 0) {
            return parseIpv6Strict(raw);
        }
        return null;
    }

    private static byte[] parseIpv4Strict(String s) {
        String[] parts = s.split("\\.", -1);
        if (parts.length != 4) return null;
        byte[] out = new byte[4];
        for (int i = 0; i < 4; i++) {
            String p = parts[i];
            if (p.isEmpty() || p.length() > 3) return null;
            if (p.length() > 1 && p.charAt(0) == '0') return null;
            int val = 0;
            for (int j = 0; j < p.length(); j++) {
                char c = p.charAt(j);
                if (c < '0' || c > '9') return null;
                val = val * 10 + (c - '0');
            }
            if (val < 0 || val > 255) return null;
            out[i] = (byte) val;
        }
        return out;
    }

    private static byte[] parseIpv6Strict(String raw) {
        String ip = raw.toLowerCase(Locale.ROOT);
        if (ip.indexOf('.') >= 0) {
            int lastColon = ip.lastIndexOf(':');
            if (lastColon < 0) return null;
            byte[] v4 = parseIpv4Strict(ip.substring(lastColon + 1));
            if (v4 == null) return null;
            int hi = ((v4[0] & 0xff) << 8) | (v4[1] & 0xff);
            int lo = ((v4[2] & 0xff) << 8) | (v4[3] & 0xff);
            ip = ip.substring(0, lastColon + 1) + Integer.toHexString(hi) + ":" + Integer.toHexString(lo);
        }
        String[] halves = ip.split("::", -1);
        if (halves.length > 2) return null;
        String[] left = halves[0].isEmpty() ? new String[0] : halves[0].split(":", -1);
        String[] right =
            halves.length == 2 && !halves[1].isEmpty() ? halves[1].split(":", -1) : new String[0];
        int missing = 8 - (left.length + right.length);
        if ((halves.length == 1 && missing != 0) || missing < 0) return null;

        byte[] out = new byte[16];
        int idx = 0;
        for (String g : left) {
            int v = parseHexGroup(g);
            if (v < 0) return null;
            out[idx++] = (byte) ((v >>> 8) & 0xff);
            out[idx++] = (byte) (v & 0xff);
        }
        idx += missing * 2;
        for (String g : right) {
            int v = parseHexGroup(g);
            if (v < 0) return null;
            out[idx++] = (byte) ((v >>> 8) & 0xff);
            out[idx++] = (byte) (v & 0xff);
        }
        return idx == 16 ? out : null;
    }

    private static int parseHexGroup(String g) {
        if (g.isEmpty() || g.length() > 4) return -1;
        int val = 0;
        for (int i = 0; i < g.length(); i++) {
            int d = Character.digit(g.charAt(i), 16);
            if (d < 0) return -1;
            val = (val << 4) | d;
        }
        return val;
    }

    /** Sliding-window per-host open rate limiter (30 opens / 10s, max 256 keys). */
    public static final class HostRateLimiter {
        private final int maxOpens;
        private final long windowMs;
        private final LinkedHashMap<String, Deque<Long>> buckets = new LinkedHashMap<>();

        public HostRateLimiter() {
            this(DEFAULT_MAX_OPENS_PER_HOST, DEFAULT_HOST_RATE_WINDOW_MS);
        }

        public HostRateLimiter(int maxOpens, long windowMs) {
            this.maxOpens = maxOpens;
            this.windowMs = windowMs;
        }

        public synchronized boolean allow(String rawHost, long nowMs) {
            if (maxOpens <= 0 || windowMs <= 0) return true;
            if (rawHost == null || rawHost.trim().isEmpty()) return false;
            String host = rawHost.trim().toLowerCase(Locale.ROOT);

            long cutoff = nowMs - windowMs;
            if (!buckets.containsKey(host) && buckets.size() >= MAX_HOST_RATE_KEYS) {
                Iterator<Map.Entry<String, Deque<Long>>> it = buckets.entrySet().iterator();
                while (it.hasNext()) {
                    Deque<Long> q = it.next().getValue();
                    if (q.isEmpty() || q.peekLast() <= cutoff) {
                        it.remove();
                    }
                }
                if (buckets.size() >= MAX_HOST_RATE_KEYS) {
                    Iterator<String> keyIt = buckets.keySet().iterator();
                    if (keyIt.hasNext()) {
                        keyIt.next();
                        keyIt.remove();
                    }
                }
            }
            Deque<Long> q = buckets.get(host);
            if (q == null) {
                q = new ArrayDeque<>();
                buckets.put(host, q);
            }
            while (!q.isEmpty() && q.peekFirst() <= cutoff) {
                q.pollFirst();
            }
            if (q.size() >= maxOpens) {
                return false;
            }
            q.addLast(nowMs);
            return true;
        }

        public synchronized void clear() {
            buckets.clear();
        }
    }
}
