package ai.omniaura.ditto;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.net.InetAddress;
import java.net.URI;
import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

public class DittoEgressPolicyTest {

    @Test
    public void blocksPrivateLoopbackMetadataCgnatAndMappedIpv6() {
        String[] blocked = new String[] {
            "0.0.0.0",
            "10.0.0.1",
            "100.64.0.1",
            "100.127.255.254",
            "127.0.0.1",
            "169.254.169.254",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "192.0.2.1",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "::1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.1.1",
            "64:ff9b::93.184.216.34",
            "fc00::1",
            "fd12:3456::1",
            "fe80::1",
            "fe80::1%wlan0",
            "ff02::1",
            "2001:db8::1",
            "2002:c0a8:0101::1",
        };
        for (String ip : blocked) {
            assertTrue("Expected blocked IP: " + ip, DittoEgressPolicy.isBlockedIpString(ip));
        }
    }

    @Test
    public void allowsPublicIpv4AndIpv6() {
        String[] allowed = new String[] {
            "1.1.1.1",
            "8.8.8.8",
            "93.184.216.34",
            "2606:2800:220:1:248:1893:25c8:1946",
        };
        for (String ip : allowed) {
            assertFalse("Expected public IP: " + ip, DittoEgressPolicy.isBlockedIpString(ip));
        }
    }

    @Test
    public void validatesPortsAndBlockedHostnames() throws Exception {
        DittoEgressPolicy.ValidatedTarget ok = DittoEgressPolicy.validateTarget("example.com", 443);
        assertEquals("example.com", ok.host);
        assertEquals(443, ok.port);

        try {
            DittoEgressPolicy.validateTarget("example.com", 22);
            fail("Expected blocked_port");
        } catch (DittoEgressPolicy.PolicyException e) {
            assertEquals("blocked_port", e.code);
        }

        String[] localHosts = new String[] {
            "localhost",
            "foo.localhost",
            "printer.local",
            "router.lan",
            "service.internal",
            "metadata.google.internal",
            "192.168.0.1",
        };
        for (String host : localHosts) {
            try {
                DittoEgressPolicy.validateTarget(host, 443);
                fail("Expected blocked_ip for " + host);
            } catch (DittoEgressPolicy.PolicyException e) {
                assertEquals("blocked_ip", e.code);
            }
        }
    }

    @Test
    public void rejectsMixedPublicAndPrivateDnsRebinding() {
        DittoEgressPolicy.DnsResolver mixed = host ->
            new InetAddress[] {
                InetAddress.getByAddress(new byte[] { 93, (byte) 184, (byte) 216, 34 }),
                InetAddress.getByAddress(new byte[] { (byte) 192, (byte) 168, 1, 50 }),
            };
        try {
            DittoEgressPolicy.safeDial("rebind.example", 443, mixed, Collections::emptyList, 1000, 1000);
            fail("Expected blocked_ip on mixed DNS answer");
        } catch (DittoEgressPolicy.PolicyException e) {
            assertEquals("blocked_ip", e.code);
        }
    }

    @Test
    public void rejectsThisDevicesOwnPublicAddressesAndLocalIpv6Network() throws Exception {
        DittoEgressPolicy.OwnAddresses own = () ->
            Arrays.asList(
                InetAddress.getByName("93.184.216.34"),
                InetAddress.getByName("2606:2800:220:1::5")
            );
        String[] blocked = new String[] {
            "93.184.216.34",
            "::ffff:93.184.216.34",
            "2606:2800:220:1::5",
            "2606:2800:220:1::9",
        };
        for (String ip : blocked) {
            DittoEgressPolicy.DnsResolver resolver = host ->
                new InetAddress[] { InetAddress.getByName(ip) };
            for (String host : new String[] { ip, "rebind.example" }) {
                try {
                    DittoEgressPolicy.safeDial(host, 443, resolver, own, 1, 1000);
                    fail("Expected blocked_ip for " + host + " at " + ip);
                } catch (DittoEgressPolicy.PolicyException e) {
                    assertEquals("blocked_ip", e.code);
                }
            }
        }
        for (String ip : new String[] { "93.184.216.35", "2606:2800:220:2::5" }) {
            assertFalse(DittoEgressPolicy.isOnOwnNetwork(InetAddress.getByName(ip), own.read()));
        }
    }

    @Test
    public void refusesToDialWhenOwnAddressesCannotBeRead() {
        DittoEgressPolicy.OwnAddresses unreadable = () -> {
            throw new java.io.IOException("unavailable");
        };
        try {
            DittoEgressPolicy.safeDial("1.1.1.1", 443, InetAddress::getAllByName, unreadable, 1, 1000);
            fail("Expected connect_failed");
        } catch (DittoEgressPolicy.PolicyException e) {
            assertEquals("connect_failed", e.code);
            assertEquals("Could not read this device's addresses.", e.getMessage());
        }
    }

    @Test
    public void validatesRelayUriAndRateLimiter() throws Exception {
        URI prod = DittoEgressPolicy.validateRelayUri("https://api.heyditto.ai", false);
        assertEquals("wss://api.heyditto.ai/api/v5/desktop/egress/ws", prod.toString());

        URI preview = DittoEgressPolicy.validateRelayUri("https://pr-42-api.heyditto.ai", false);
        assertEquals("wss://pr-42-api.heyditto.ai/api/v5/desktop/egress/ws", preview.toString());

        try {
            DittoEgressPolicy.validateRelayUri("https://evil.example.com", false);
            fail("Expected untrusted host rejection");
        } catch (DittoEgressPolicy.PolicyException e) {
            assertEquals("invalid", e.code);
        }

        DittoEgressPolicy.HostRateLimiter limiter = new DittoEgressPolicy.HostRateLimiter(2, 10_000L);
        assertFalse(limiter.allow(null, 1000L));
        assertFalse(limiter.allow("", 1000L));
        assertFalse(limiter.allow("   ", 1000L));
        assertTrue(limiter.allow("example.com", 1000L));
        assertTrue(limiter.allow("EXAMPLE.COM", 2000L));
        assertFalse(limiter.allow("example.com", 3000L));
        assertTrue(limiter.allow("example.com", 12_000L));
    }

    @Test
    public void binaryProtocolRoundTrip() {
        byte[] payload = "hello".getBytes();
        byte[] encoded = DittoEgressProtocol.encodeFrame(DittoEgressProtocol.FRAME_DATA, 42L, payload);
        DittoEgressProtocol.Frame decoded = DittoEgressProtocol.decodeFrame(encoded);
        assertNotNull(decoded);
        assertEquals(DittoEgressProtocol.FRAME_DATA, decoded.type);
        assertEquals(42L, decoded.streamId);
        assertArrayEquals(payload, decoded.payload);

        byte[] win = DittoEgressProtocol.encodeWindow(7L, 65536L);
        DittoEgressProtocol.Frame winFrame = DittoEgressProtocol.decodeFrame(win);
        assertNotNull(winFrame);
        assertEquals(DittoEgressProtocol.FRAME_WINDOW, winFrame.type);
        assertEquals(7L, winFrame.streamId);
        assertEquals(65536L, DittoEgressProtocol.decodeWindowDelta(winFrame.payload));
    }
}
