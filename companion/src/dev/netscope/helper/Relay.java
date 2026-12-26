package dev.netscope.helper;

import android.util.Log;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.DatagramChannel;
import java.nio.channels.SelectionKey;
import java.nio.channels.Selector;
import java.nio.channels.SocketChannel;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;

/**
 * Turns the packets of the chosen apps back into connections. Web ports go to NetScope, which finds the server by the
 * name in the TLS handshake or the Host header. Everything else goes straight to where the app wanted it.
 * One thread owns all state; a second one only reads packets.
 */
final class Relay implements Runnable {
    interface Shield { void protect(SocketChannel c); void protect(DatagramChannel c); }

    static final int MTU = 16000;
    private static final int FIN = 1, SYN = 2, RST = 4, PSH = 8, ACK = 16, TCP = 6, UDP = 17, IP_HEAD = 20, TCP_HEAD = 20, UDP_HEAD = 8;
    private static final int UP = 32 * 1024, DOWN = 64 * 1024, MAX_UDP = 256, MAX_RETRIES = 8, TICK_MS = 500, RETRY_MS = 1000, UDP_IDLE_MS = 60_000, HALF_CLOSED_MS = 60_000;

    private final FileInputStream in;
    private final FileOutputStream out;
    private final int proxyPort;
    private final Shield shield;
    private final Selector selector = Selector.open();
    private final ArrayBlockingQueue<byte[]> packets = new ArrayBlockingQueue<>(1024);
    private final Map<Long, Tcp> tcp = new HashMap<>();
    private final Map<Long, Udp> udp = new HashMap<>();
    private final byte[] packet = new byte[MTU];
    private int packetId;
    private volatile boolean stopped;

    /** One connection of an app. Sequence numbers wrap, so they are only compared by their difference. */
    private static final class Tcp {
        long id; int app, server, appPort, serverPort;
        SocketChannel remote; SelectionKey key;
        int firstSeq, received, acked, sent, window, scale, mss = 536;
        boolean scaled, connected, established, appDone, shut, remoteDone, finSent, finAcked;
        final byte[] up = new byte[UP], down = new byte[DOWN];
        int upLength, downLength, retries; long progress;
        int inFlight() { return sent - acked - (finSent && !finAcked ? 1 : 0); }
    }
    private static final class Udp { long id; int app, server, appPort, serverPort; DatagramChannel remote; SelectionKey key; long used; }

    Relay(FileInputStream in, FileOutputStream out, int proxyPort, Shield shield) throws IOException {
        this.in = in; this.out = out; this.proxyPort = proxyPort; this.shield = shield;
    }

    void stop() { stopped = true; selector.wakeup(); }

    /** Runs on its own thread. */
    void readPackets() {
        byte[] buffer = new byte[65536];
        try {
            while (!stopped) {
                int n = in.read(buffer);
                if (n < 0) break;
                if (n == 0) continue;
                packets.put(java.util.Arrays.copyOf(buffer, n));
                selector.wakeup();
            }
        } catch (IOException | InterruptedException e) {
            if (!stopped) Log.w("NetScope", "Reading packets ended", e);
        }
        stop();
    }

    @Override
    public void run() {
        long ticked = 0;
        try {
            while (!stopped) {
                selector.select(TICK_MS);
                for (byte[] p; (p = packets.poll()) != null; ) if (p.length >= IP_HEAD && (p[0] & 0xf0) == 0x40) receive(p);
                for (SelectionKey key : selector.selectedKeys()) {
                    if (!key.isValid()) continue;
                    if (key.attachment() instanceof Tcp) ready((Tcp) key.attachment()); else answer((Udp) key.attachment());
                }
                selector.selectedKeys().clear();
                long now = System.currentTimeMillis();
                if (now - ticked >= TICK_MS) { ticked = now; tick(now); }
            }
        } catch (IOException | RuntimeException e) {
            Log.e("NetScope", "The relay ended", e);
        } finally {
            for (Tcp c : new ArrayList<>(tcp.values())) close(c);
            for (Udp u : new ArrayList<>(udp.values())) close(u);
            try { selector.close(); in.close(); out.close(); } catch (IOException ignored) { }
        }
    }

    private void receive(byte[] p) throws IOException {
        int head = (p[0] & 15) * 4, length = Math.min(u16(p, 2), p.length), protocol = p[9];
        // A later fragment has no ports. Packets of this device are only split when they are larger than the MTU.
        if ((u16(p, 6) & 0x3fff) != 0 || head < IP_HEAD) return;
        if (protocol == TCP && length >= head + TCP_HEAD) onTcp(p, head, length);
        else if (protocol == UDP && length >= head + UDP_HEAD) onUdp(p, head, length);
    }

    /* TCP */
    private void onTcp(byte[] p, int head, int length) throws IOException {
        int appPort = u16(p, head), serverPort = u16(p, head + 2), server = i32(p, 16), seq = i32(p, head + 4), ack = i32(p, head + 8), flags = p[head + 13] & 0xff, options = (p[head + 12] >> 4 & 15) * 4;
        int data = head + options, n = length - data;
        if (options < TCP_HEAD || n < 0) return;
        long id = id(appPort, server, serverPort);
        Tcp c = tcp.get(id);
        if ((flags & RST) != 0) { if (c != null) close(c); return; }
        if ((flags & SYN) != 0) {
            if (c != null && c.firstSeq == seq) { if (c.connected && !c.established) segment(c, c.acked, SYN | ACK, null, 0, 0); return; }
            if (c != null) close(c);
            open(p, head, options, id, server, appPort, serverPort, seq);
            return;
        }
        if (c == null) {
            Tcp gone = new Tcp();
            gone.app = i32(p, 12); gone.server = server; gone.appPort = appPort; gone.serverPort = serverPort; gone.received = seq + n + (flags & FIN);
            segment(gone, (flags & ACK) != 0 ? ack : 0, RST | ACK, null, 0, 0);
            return;
        }
        if (!c.connected || (flags & ACK) == 0) return;
        int newly = ack - c.acked;
        if (newly > 0 && newly <= c.sent - c.acked) {
            if (!c.established) { c.established = true; newly--; }
            int bytes = Math.min(newly, c.downLength);
            System.arraycopy(c.down, bytes, c.down, 0, c.downLength - bytes);
            c.downLength -= bytes;
            c.acked = ack;
            if (c.finSent && ack == c.sent) c.finAcked = true;
            c.retries = 0;
            c.progress = System.currentTimeMillis();
        }
        c.window = u16(p, head + 14) << c.scale;
        int skip = c.received - seq;
        boolean answer = n > 0 || (n == 0 && skip != 0);
        if (n > 0 && skip >= 0 && skip < n && !c.appDone) {
            int take = Math.min(n - skip, UP - c.upLength);
            System.arraycopy(p, data + skip, c.up, c.upLength, take);
            c.upLength += take;
            c.received += take;
        }
        if ((flags & FIN) != 0) { if (!c.appDone && seq + n == c.received) { c.appDone = true; c.received++; } answer = true; }
        if (!flushUp(c)) return;
        int before = c.sent;
        pump(c, false);
        // Data carries the acknowledgement along; without any, it goes on its own.
        if (answer && c.sent == before) segment(c, c.sent, ACK, null, 0, 0);
        settle(c);
    }

    private void open(byte[] p, int head, int options, long id, int server, int appPort, int serverPort, int seq) {
        Tcp c = new Tcp();
        c.id = id; c.app = i32(p, 12); c.server = server; c.appPort = appPort; c.serverPort = serverPort; c.firstSeq = seq; c.received = seq + 1; c.window = u16(p, head + 14); c.progress = System.currentTimeMillis();
        for (int i = head + TCP_HEAD, end = head + options; i < end && p[i] != 0; ) {
            if (p[i] == 1) { i++; continue; }
            if (i + 1 >= end || p[i + 1] < 2) break;
            if (p[i] == 2 && i + 3 < end) c.mss = u16(p, i + 2);
            if (p[i] == 3 && i + 2 < end) { c.scaled = true; c.scale = Math.min(14, p[i + 2]); }
            i += p[i + 1];
        }
        c.mss = Math.max(88, Math.min(c.mss, MTU - IP_HEAD - TCP_HEAD));
        tcp.put(id, c);
        try {
            c.remote = SocketChannel.open();
            c.remote.configureBlocking(false);
            c.remote.socket().setTcpNoDelay(true);
            boolean web = serverPort == 80 || serverPort == 443;
            if (!web) shield.protect(c.remote);
            boolean done = c.remote.connect(web ? new InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), proxyPort) : new InetSocketAddress(address(server), serverPort));
            c.key = c.remote.register(selector, done ? 0 : SelectionKey.OP_CONNECT, c);
            if (done) connected(c);
        } catch (IOException | RuntimeException e) { refuse(c); }
    }

    private void connected(Tcp c) throws IOException {
        c.connected = true;
        c.acked = (int) System.nanoTime();
        segment(c, c.acked, SYN | ACK, null, 0, 0);
        c.sent = c.acked + 1;
        c.progress = System.currentTimeMillis();
        interest(c);
    }

    private void refuse(Tcp c) {
        try { segment(c, c.connected ? c.sent : 0, RST | ACK, null, 0, 0); } catch (IOException ignored) { }
        close(c);
    }

    private void ready(Tcp c) throws IOException {
        try {
            if (c.key.isConnectable()) { if (c.remote.finishConnect()) connected(c); return; }
            if (c.key.isWritable()) {
                boolean full = UP - c.upLength < c.mss;
                if (!flushUp(c)) return;
                if (full && UP - c.upLength >= c.mss) segment(c, c.sent, ACK, null, 0, 0);
            }
            if (c.key.isReadable()) {
                int n = c.remote.read(ByteBuffer.wrap(c.down, c.downLength, DOWN - c.downLength));
                if (n < 0) c.remoteDone = true; else c.downLength += n;
                pump(c, false);
            }
        } catch (IOException e) { refuse(c); return; }
        settle(c);
    }

    /** False when the connection is gone. */
    private boolean flushUp(Tcp c) {
        try {
            if (c.upLength > 0) {
                int n = c.remote.write(ByteBuffer.wrap(c.up, 0, c.upLength));
                System.arraycopy(c.up, n, c.up, 0, c.upLength - n);
                c.upLength -= n;
            }
            if (c.appDone && c.upLength == 0 && !c.shut) { c.shut = true; c.remote.socket().shutdownOutput(); }
            return true;
        } catch (IOException e) { refuse(c); return false; }
    }

    /** Sends what the app has room for. `probe` sends one byte into a closed window, to hear when it opens. */
    private void pump(Tcp c, boolean probe) throws IOException {
        if (!c.established || c.finSent) return;
        int room = probe ? Math.max(1, c.window) : c.window;
        for (int flying; (flying = c.inFlight()) < c.downLength && flying < room; ) {
            int n = Math.min(c.mss, Math.min(c.downLength, room) - flying);
            if (flying == 0) c.progress = System.currentTimeMillis();
            segment(c, c.sent, ACK | PSH, c.down, flying, n);
            c.sent += n;
        }
        if (c.remoteDone && c.inFlight() == c.downLength) {
            segment(c, c.sent, FIN | ACK, null, 0, 0);
            c.sent++;
            c.finSent = true;
            c.progress = System.currentTimeMillis();
        }
    }

    private void settle(Tcp c) {
        if (c.appDone && c.finAcked) close(c); else interest(c);
    }
    private void interest(Tcp c) {
        if (c.key.isValid()) c.key.interestOps((c.upLength > 0 ? SelectionKey.OP_WRITE : 0) | (!c.remoteDone && c.downLength < DOWN ? SelectionKey.OP_READ : 0));
    }

    private void tick(long now) throws IOException {
        for (Tcp c : new ArrayList<>(tcp.values())) {
            if (!c.connected) continue;
            long quiet = now - c.progress;
            if (c.finAcked && quiet > HALF_CLOSED_MS) { refuse(c); continue; }
            if (c.sent == c.acked) { if (c.downLength > 0 && quiet > RETRY_MS) pump(c, true); continue; }
            if (quiet < (long) RETRY_MS << c.retries) continue;
            if (++c.retries > MAX_RETRIES) { refuse(c); continue; }
            if (!c.established) segment(c, c.acked, SYN | ACK, null, 0, 0);
            else if (c.inFlight() > 0) segment(c, c.acked, ACK | PSH, c.down, 0, Math.min(c.mss, c.inFlight()));
            else segment(c, c.acked, FIN | ACK, null, 0, 0);
        }
        for (Udp u : new ArrayList<>(udp.values())) if (now - u.used > UDP_IDLE_MS) close(u);
    }

    private void close(Tcp c) {
        tcp.remove(c.id, c);
        if (c.key != null) c.key.cancel();
        try { if (c.remote != null) c.remote.close(); } catch (IOException ignored) { }
    }

    private void segment(Tcp c, int seq, int flags, byte[] data, int offset, int n) throws IOException {
        boolean syn = (flags & SYN) != 0;
        int options = !syn ? 0 : c.scaled ? 8 : 4, size = TCP_HEAD + options + n, t = IP_HEAD;
        java.util.Arrays.fill(packet, 0, IP_HEAD + TCP_HEAD + options, (byte) 0);
        put16(packet, t, c.serverPort); put16(packet, t + 2, c.appPort); put32(packet, t + 4, seq); put32(packet, t + 8, c.received);
        packet[t + 12] = (byte) ((TCP_HEAD + options) / 4 << 4); packet[t + 13] = (byte) flags; put16(packet, t + 14, UP - c.upLength);
        if (syn) { packet[t + 20] = 2; packet[t + 21] = 4; put16(packet, t + 22, MTU - IP_HEAD - TCP_HEAD); }
        if (syn && c.scaled) { packet[t + 24] = 1; packet[t + 25] = 3; packet[t + 26] = 3; }
        if (n > 0) System.arraycopy(data, offset, packet, t + TCP_HEAD + options, n);
        send(TCP, c.server, c.app, size, t + 16);
    }

    /* UDP */
    private void onUdp(byte[] p, int head, int length) throws IOException {
        int appPort = u16(p, head), serverPort = u16(p, head + 2), server = i32(p, 16);
        // HTTP/3 can't be read, and an app that is told so at once falls back to what can.
        if (serverPort == 443) { unreachable(p, head); return; }
        long id = id(appPort, server, serverPort);
        Udp u = udp.get(id);
        try {
            if (u == null) {
                if (udp.size() >= MAX_UDP) return;
                u = new Udp();
                u.id = id; u.app = i32(p, 12); u.server = server; u.appPort = appPort; u.serverPort = serverPort;
                u.remote = DatagramChannel.open();
                udp.put(id, u);
                shield.protect(u.remote);
                u.remote.configureBlocking(false);
                u.remote.connect(new InetSocketAddress(address(server), serverPort));
                u.key = u.remote.register(selector, SelectionKey.OP_READ, u);
            }
            u.used = System.currentTimeMillis();
            u.remote.write(ByteBuffer.wrap(p, head + UDP_HEAD, length - head - UDP_HEAD));
        } catch (IOException | RuntimeException e) { if (u != null) close(u); }
    }

    private void answer(Udp u) throws IOException {
        int data = IP_HEAD + UDP_HEAD;
        while (true) {
            ByteBuffer b = ByteBuffer.wrap(packet, data, MTU - data);
            int n;
            try { n = u.remote.read(b); } catch (IOException e) { close(u); return; }
            if (n <= 0) return;
            u.used = System.currentTimeMillis();
            put16(packet, IP_HEAD, u.serverPort); put16(packet, IP_HEAD + 2, u.appPort); put16(packet, IP_HEAD + 4, UDP_HEAD + n); put16(packet, IP_HEAD + 6, 0);
            send(UDP, u.server, u.app, UDP_HEAD + n, IP_HEAD + 6);
        }
    }
    private void close(Udp u) {
        udp.remove(u.id, u);
        if (u.key != null) u.key.cancel();
        try { if (u.remote != null) u.remote.close(); } catch (IOException ignored) { }
    }

    /** ICMP "port unreachable", with the start of the packet it is about. */
    private void unreachable(byte[] p, int head) throws IOException {
        int quoted = head + UDP_HEAD, size = 8 + quoted;
        java.util.Arrays.fill(packet, IP_HEAD, IP_HEAD + 8, (byte) 0);
        packet[IP_HEAD] = 3; packet[IP_HEAD + 1] = 3;
        System.arraycopy(p, 0, packet, IP_HEAD + 8, quoted);
        put16(packet, IP_HEAD + 2, fold(sum(packet, IP_HEAD, size)));
        send(1, i32(p, 16), i32(p, 12), size, -1);
    }

    /* Packets */
    private void send(int protocol, int from, int to, int size, int checksumAt) throws IOException {
        java.util.Arrays.fill(packet, 0, IP_HEAD, (byte) 0);
        packet[0] = 0x45; put16(packet, 2, IP_HEAD + size); put16(packet, 4, packetId++); packet[6] = 0x40; packet[8] = 64; packet[9] = (byte) protocol; put32(packet, 12, from); put32(packet, 16, to);
        put16(packet, 10, fold(sum(packet, 0, IP_HEAD)));
        if (checksumAt >= 0) {
            int check = fold(sum(packet, IP_HEAD, size) + sum(packet, 12, 8) + protocol + size);
            // Zero would mean "no checksum" for UDP.
            put16(packet, checksumAt, protocol == UDP && check == 0 ? 0xffff : check);
        }
        out.write(packet, 0, IP_HEAD + size);
    }
    private static long sum(byte[] b, int at, int n) {
        long sum = 0;
        for (int i = 0; i + 1 < n; i += 2) sum += u16(b, at + i);
        return (n & 1) == 1 ? sum + ((b[at + n - 1] & 0xff) << 8) : sum;
    }
    private static int fold(long sum) { while (sum >> 16 != 0) sum = (sum & 0xffff) + (sum >> 16); return (int) ~sum & 0xffff; }
    private static long id(int appPort, int server, int serverPort) { return (long) appPort << 48 | (long) serverPort << 32 | server & 0xffffffffL; }
    private static InetAddress address(int ip) throws IOException { byte[] b = new byte[4]; put32(b, 0, ip); return InetAddress.getByAddress(b); }
    private static int u16(byte[] b, int at) { return (b[at] & 0xff) << 8 | b[at + 1] & 0xff; }
    private static int i32(byte[] b, int at) { return u16(b, at) << 16 | u16(b, at + 2); }
    private static void put16(byte[] b, int at, int v) { b[at] = (byte) (v >> 8); b[at + 1] = (byte) v; }
    private static void put32(byte[] b, int at, int v) { put16(b, at, v >> 16); put16(b, at + 2, v); }
}
