package com.sungroup.ridereportnotes.lan;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Pure Java 17 implementation of the unified RRN-LAN-V1 P2P protocol.
 * Byte-for-byte wire compatible with desktop-app/electron/lanShareEngine.cjs!
 *
 * Supports:
 *  - Android <-> Android
 *  - Android <-> Windows Desktop
 *  - Windows Desktop <-> Windows Desktop
 */
public class LanShareProtocol {

    public static final String PROTO_VERSION = "RRN-LAN-V1";
    public static final int DISCOVERY_PORT = 48731;
    public static final int DEFAULT_TCP_PORT = 48732;
    public static final String MULTICAST_ADDR = "239.255.77.73";
    public static final int CHUNK_SIZE = 64 * 1024;
    public static final int MAX_FRAME_BYTES = 1024 * 1024;
    public static final byte FRAME_KIND_JSON = 0x01;
    public static final byte FRAME_KIND_CHUNK = 0x02;

    private static final Set<String> ALLOWED_REPORT_EXTS = new HashSet<>(
            Arrays.asList(".doc", ".docx", ".xls", ".xlsx", ".pdf"));
    private static final Set<String> ALLOWED_PHOTO_EXTS = new HashSet<>(
            Arrays.asList(".jpg", ".jpeg", ".png", ".webp", ".heic"));

    public interface EventListener {
        void onPeersUpdated(List<JSONObject> peers);
        void onConsentRequest(JSONObject request);
        void onSendAwaitingConsent(JSONObject info);
        void onTransferProgress(JSONObject progress);
        void onItemReceived(JSONObject itemRecord) throws Exception;
        void onTransferComplete(JSONObject summary);
        void onTransferError(String direction, String message);
    }

    public static final class SendItem {
        public String itemId;
        public String category; // "report" | "unclassified_photo"
        public File file;
        public String fileName;
        public String mimeType;
        public String sha256;
        public JSONObject metadata;
    }

    public static final class SessionSecrets {
        public final byte[] aesKey;
        public final String sasCode;

        public SessionSecrets(byte[] aesKey, String sasCode) {
            this.aesKey = aesKey;
            this.sasCode = sasCode;
        }
    }

    private final String deviceId = "dev-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    private final String deviceName;
    private final String platform;
    private final String appVersion;
    private final File reportsVaultDir;
    private final File photosVaultDir;
    private final File stagingDir;
    private final int discoveryPort;
    private final int preferredTcpPort;
    private final EventListener listener;

    private final SecureRandom secureRandom = new SecureRandom();
    private final ExecutorService ioPool = Executors.newCachedThreadPool();
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor();

    private volatile boolean receiveActive = false;
    private ServerSocket serverSocket;
    private volatile int boundTcpPort = 0;
    private DatagramSocket beaconSocket;
    private MulticastSocket pingResponderSocket;
    private ScheduledFuture<?> beaconTask;
    private volatile boolean discoveryActive = false;
    private MulticastSocket discoverSocket;
    private ScheduledFuture<?> pingTask;
    private final ConcurrentHashMap<String, JSONObject> discoveredPeers = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, CompletableFuture<Boolean>> pendingConsents = new ConcurrentHashMap<>();

    public LanShareProtocol(
            String deviceName,
            String platform,
            String appVersion,
            File reportsVaultDir,
            File photosVaultDir,
            File stagingDir,
            int discoveryPort,
            int preferredTcpPort,
            EventListener listener
    ) {
        this.deviceName = (deviceName == null || deviceName.trim().isEmpty()) ? "Android Device" : deviceName.trim();
        this.platform = platform;
        this.appVersion = appVersion;
        this.reportsVaultDir = reportsVaultDir;
        this.photosVaultDir = photosVaultDir;
        this.stagingDir = stagingDir;
        this.discoveryPort = discoveryPort;
        this.preferredTcpPort = preferredTcpPort;
        this.listener = listener;
        //noinspection ResultOfMethodCallIgnored
        reportsVaultDir.mkdirs();
        //noinspection ResultOfMethodCallIgnored
        photosVaultDir.mkdirs();
        //noinspection ResultOfMethodCallIgnored
        stagingDir.mkdirs();
    }

    public int getBoundTcpPort() {
        return boundTcpPort;
    }

    public boolean isReceiveActive() {
        return receiveActive;
    }

    public JSONObject getLocalInfo() {
        JSONObject obj = new JSONObject();
        try {
            obj.put("deviceId", deviceId);
            obj.put("deviceName", deviceName);
            obj.put("platform", platform);
            obj.put("receiveActive", receiveActive);
            obj.put("tcpPort", boundTcpPort);
            JSONArray ips = new JSONArray();
            for (String ip : getLocalIPv4Addresses()) ips.put(ip);
            obj.put("addresses", ips);
        } catch (Exception ignored) {
        }
        return obj;
    }

    /* ==================== CRYPTO (ECDH P-256 + HKDF-SHA256 + AES-256-GCM) ==================== */

    public static KeyPair generateEcdhP256KeyPair() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(new ECGenParameterSpec("secp256r1"));
        return kpg.generateKeyPair();
    }

    public static String encodeUncompressedPointBase64(ECPublicKey pubKey) {
        ECPoint w = pubKey.getW();
        byte[] x = toFixed32(w.getAffineX());
        byte[] y = toFixed32(w.getAffineY());
        byte[] uncompressed = new byte[65];
        uncompressed[0] = 0x04;
        System.arraycopy(x, 0, uncompressed, 1, 32);
        System.arraycopy(y, 0, uncompressed, 33, 32);
        return Base64.getEncoder().encodeToString(uncompressed);
    }

    public static PublicKey decodeUncompressedPointBase64(String b64) throws Exception {
        byte[] raw = Base64.getDecoder().decode(b64);
        if (raw.length != 65 || raw[0] != 0x04) {
            throw new IllegalArgumentException("Khóa công khai ECDH P-256 không hợp lệ.");
        }
        byte[] x = Arrays.copyOfRange(raw, 1, 33);
        byte[] y = Arrays.copyOfRange(raw, 33, 65);
        ECPoint point = new ECPoint(new BigInteger(1, x), new BigInteger(1, y));

        AlgorithmParameters params = AlgorithmParameters.getInstance("EC");
        params.init(new ECGenParameterSpec("secp256r1"));
        ECParameterSpec ecSpec = params.getParameterSpec(ECParameterSpec.class);
        KeyFactory kf = KeyFactory.getInstance("EC");
        return kf.generatePublic(new ECPublicKeySpec(point, ecSpec));
    }

    private static byte[] toFixed32(BigInteger bi) {
        byte[] raw = bi.toByteArray();
        byte[] out = new byte[32];
        if (raw.length == 32) return raw;
        if (raw.length > 32) {
            System.arraycopy(raw, raw.length - 32, out, 0, 32);
        } else {
            System.arraycopy(raw, 0, out, 32 - raw.length, raw.length);
        }
        return out;
    }

    private static byte[] hkdfSha256(byte[] ikm, byte[] salt, byte[] info, int length) throws Exception {
        Mac extractMac = Mac.getInstance("HmacSHA256");
        extractMac.init(new SecretKeySpec(salt, "HmacSHA256"));
        byte[] prk = extractMac.doFinal(ikm);

        Mac expandMac = Mac.getInstance("HmacSHA256");
        expandMac.init(new SecretKeySpec(prk, "HmacSHA256"));
        byte[] okm = new byte[length];
        byte[] t = new byte[0];
        int offset = 0;
        byte counter = 1;
        while (offset < length) {
            expandMac.reset();
            expandMac.update(t);
            expandMac.update(info);
            expandMac.update(counter++);
            t = expandMac.doFinal();
            int copyLen = Math.min(t.length, length - offset);
            System.arraycopy(t, 0, okm, offset, copyLen);
            offset += copyLen;
        }
        return okm;
    }

    public static SessionSecrets deriveSessionSecrets(KeyPair myPair, String myPubB64, String peerPubB64) throws Exception {
        PublicKey peerPub = decodeUncompressedPointBase64(peerPubB64);
        KeyAgreement ka = KeyAgreement.getInstance("ECDH");
        ka.init(myPair.getPrivate());
        ka.doPhase(peerPub, true);
        byte[] sharedSecret = ka.generateSecret();

        String first = myPubB64.compareTo(peerPubB64) <= 0 ? myPubB64 : peerPubB64;
        String second = myPubB64.compareTo(peerPubB64) <= 0 ? peerPubB64 : myPubB64;

        byte[] salt = "RRN-LAN-V1-SALT".getBytes(StandardCharsets.UTF_8);
        byte[] info = ("RRN-LAN-V1-KEY:" + first + ":" + second).getBytes(StandardCharsets.UTF_8);
        byte[] aesKey = hkdfSha256(sharedSecret, salt, info, 32);

        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        sha.update("RRN-LAN-V1-SAS:".getBytes(StandardCharsets.UTF_8));
        sha.update(sharedSecret);
        sha.update(":".getBytes(StandardCharsets.UTF_8));
        sha.update(first.getBytes(StandardCharsets.UTF_8));
        sha.update(":".getBytes(StandardCharsets.UTF_8));
        sha.update(second.getBytes(StandardCharsets.UTF_8));
        byte[] sasDigest = sha.digest();
        long unsigned = ((long) (sasDigest[0] & 0xff) << 24)
                | ((long) (sasDigest[1] & 0xff) << 16)
                | ((long) (sasDigest[2] & 0xff) << 8)
                | ((long) (sasDigest[3] & 0xff));
        String sasCode = String.format(Locale.US, "%06d", unsigned % 1000000L);
        return new SessionSecrets(aesKey, sasCode);
    }

    public byte[] encryptFrame(byte[] aesKey, byte frameKind, byte[] body, int bodyLen) throws Exception {
        byte[] iv = new byte[12];
        secureRandom.nextBytes(iv);
        byte[] plain = new byte[1 + bodyLen];
        plain[0] = frameKind;
        System.arraycopy(body, 0, plain, 1, bodyLen);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(aesKey, "AES"), new GCMParameterSpec(128, iv));
        byte[] encWithTag = cipher.doFinal(plain);

        byte[] frame = new byte[12 + encWithTag.length];
        System.arraycopy(iv, 0, frame, 0, 12);
        System.arraycopy(encWithTag, 0, frame, 12, encWithTag.length);
        return frame;
    }

    public static byte[] decryptFrame(byte[] aesKey, byte[] frame) throws Exception {
        if (frame.length < 12 + 16 + 1) {
            throw new IOException("Gói mã hóa không hợp lệ.");
        }
        byte[] iv = Arrays.copyOfRange(frame, 0, 12);
        byte[] encWithTag = Arrays.copyOfRange(frame, 12, frame.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(aesKey, "AES"), new GCMParameterSpec(128, iv));
        return cipher.doFinal(encWithTag);
    }

    /* ==================== FILE SANITIZATION & SHA-256 ==================== */

    public static String sanitizeInboundFileName(String rawName, String category) throws IOException {
        String normalized = (rawName == null ? "" : rawName).replace('\\', '/');
        int slash = normalized.lastIndexOf('/');
        String base = (slash >= 0 ? normalized.substring(slash + 1) : normalized).trim();
        base = base.replaceAll("[\\x00-\\x1f<>:\"/\\\\|?*]", "_").replaceFirst("^\\.+", "");
        if (base.length() > 140) base = base.substring(0, 140);
        if (base.isEmpty() || ".".equals(base) || "..".equals(base)) {
            throw new IOException("Tên tệp không hợp lệ.");
        }
        int dot = base.lastIndexOf('.');
        String ext = dot >= 0 ? base.substring(dot).toLowerCase(Locale.US) : "";
        if ("report".equals(category)) {
            if (!ALLOWED_REPORT_EXTS.contains(ext)) {
                throw new IOException("Định dạng báo cáo không được phép: " + ext);
            }
        } else if ("unclassified_photo".equals(category)) {
            if (!ALLOWED_PHOTO_EXTS.contains(ext)) {
                throw new IOException("Định dạng ảnh không được phép: " + ext);
            }
        } else {
            throw new IOException("Loại dữ liệu không hợp lệ: " + category);
        }
        return base;
    }

    public static File resolveNonOverwriteFile(File dir, String safeFileName) throws IOException {
        String canonicalDir = dir.getCanonicalPath();
        int dot = safeFileName.lastIndexOf('.');
        String stem = dot >= 0 ? safeFileName.substring(0, dot) : safeFileName;
        String ext = dot >= 0 ? safeFileName.substring(dot) : "";
        String candidate = safeFileName;
        int counter = 1;
        File target = new File(dir, candidate);
        while (target.exists()) {
            candidate = stem + " (" + counter + ")" + ext;
            counter++;
            target = new File(dir, candidate);
        }
        String canonicalTarget = target.getCanonicalPath();
        if (!canonicalTarget.startsWith(canonicalDir + File.separator)) {
            throw new IOException("Vi phạm đường dẫn lưu trữ cho phép (Path Traversal).");
        }
        return target;
    }

    public static String sha256File(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[CHUNK_SIZE];
            int n;
            while ((n = fis.read(buf)) > 0) {
                md.update(buf, 0, n);
            }
        }
        return bytesToHex(md.digest());
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static void writeFrame(DataOutputStream dos, byte[] payload) throws IOException {
        dos.writeInt(payload.length);
        dos.write(payload);
        dos.flush();
    }

    private static byte[] readFrame(DataInputStream dis) throws IOException {
        int len = dis.readInt();
        if (len <= 0 || len > MAX_FRAME_BYTES) {
            throw new IOException("Kích thước khung dữ liệu không hợp lệ (" + len + ").");
        }
        byte[] buf = new byte[len];
        dis.readFully(buf);
        return buf;
    }

    private static boolean isExcludedCellularOrVpnInterface(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.US);
        return lower.startsWith("rmnet")
                || lower.startsWith("ccmni")
                || lower.startsWith("pdp")
                || lower.startsWith("tun")
                || lower.startsWith("tap")
                || lower.startsWith("ppp")
                || lower.startsWith("dummy")
                || lower.startsWith("lo");
    }

    private static boolean isPreferredLanInterface(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.US);
        return lower.startsWith("wlan")
                || lower.startsWith("ap")
                || lower.startsWith("swlan")
                || lower.startsWith("softap")
                || lower.startsWith("eth")
                || lower.startsWith("en")
                || lower.startsWith("br")
                || lower.startsWith("rndis")
                || lower.contains("wi-fi")
                || lower.contains("wifi");
    }

    private static List<NetworkInterface> getLanNetworkInterfaces() {
        List<NetworkInterface> preferred = new ArrayList<>();
        List<NetworkInterface> fallback = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName();
                if (isExcludedCellularOrVpnInterface(name)) continue;
                if (isPreferredLanInterface(name)) {
                    preferred.add(ni);
                } else {
                    fallback.add(ni);
                }
            }
        } catch (Exception ignored) {
        }
        preferred.addAll(fallback);
        return preferred;
    }

    public static List<String> getLocalIPv4Addresses() {
        List<String> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : getLanNetworkInterfaces()) {
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (!a.isLoopbackAddress() && !a.isLinkLocalAddress() && a.getAddress().length == 4) {
                        String host = a.getHostAddress();
                        if (host != null && !out.contains(host)) {
                            out.add(host);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    /**
     * Checks whether a file with identical SHA-256 already exists in targetDir (anti-duplication).
     * Returns the existing matching file if found, or null if unique.
     */
    public static File findIdenticalFileInDir(File targetDir, String safeFileName, String expectedSha256) {
        if (targetDir == null || !targetDir.isDirectory() || expectedSha256 == null || expectedSha256.isEmpty()) {
            return null;
        }
        try {
            File exact = new File(targetDir, safeFileName);
            if (exact.exists() && exact.isFile() && expectedSha256.equalsIgnoreCase(sha256File(exact))) {
                return exact;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    /* ==================== RECEIVE MODE ==================== */

    public synchronized JSONObject startReceiveMode() throws IOException {
        if (receiveActive) return getLocalInfo();

        ServerSocket ss;
        try {
            ss = new ServerSocket(preferredTcpPort);
        } catch (IOException busy) {
            ss = new ServerSocket(0);
        }
        this.serverSocket = ss;
        this.boundTcpPort = ss.getLocalPort();
        this.receiveActive = true;

        ioPool.execute(() -> {
            while (receiveActive && serverSocket != null && !serverSocket.isClosed()) {
                try {
                    Socket client = serverSocket.accept();
                    ioPool.execute(() -> handleIncomingSocket(client));
                } catch (IOException e) {
                    if (receiveActive) {
                        listener.onTransferError("receive", "Lỗi máy chủ nhận: " + e.getMessage());
                    }
                }
            }
        });

        if (discoveryPort > 0) {
            try {
                beaconSocket = new DatagramSocket();
                beaconSocket.setBroadcast(true);
                if (beaconTask != null) {
                    beaconTask.cancel(false);
                }
                beaconTask = scheduler.scheduleAtFixedRate(this::broadcastBeaconSafe, 0, 1500, TimeUnit.MILLISECONDS);
            } catch (Exception ignored) {
            }

            // Active UDP PING responder: enables instant discovery on Android Mobile Hotspot / strict routers
            // where broadcast/multicast may be filtered by directly replying via unicast to sender PING packets.
            try {
                MulticastSocket responder = new MulticastSocket(null);
                responder.setReuseAddress(true);
                responder.setBroadcast(true);
                responder.bind(new InetSocketAddress(discoveryPort));
                joinMulticastOnLanInterfaces(responder, discoveryPort);
                this.pingResponderSocket = responder;
                ioPool.execute(() -> {
                    byte[] buf = new byte[2048];
                    while (receiveActive && pingResponderSocket != null && !pingResponderSocket.isClosed()) {
                        try {
                            DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                            pingResponderSocket.receive(pkt);
                            String txt = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                            JSONObject msg = new JSONObject(txt);
                            if (PROTO_VERSION.equals(msg.optString("proto"))
                                    && "PING".equals(msg.optString("type"))
                                    && !deviceId.equals(msg.optString("deviceId"))) {
                                byte[] reply = buildBeaconBytes();
                                if (reply != null) {
                                    pingResponderSocket.send(new DatagramPacket(reply, reply.length, pkt.getAddress(), pkt.getPort()));
                                    if (pkt.getPort() != discoveryPort) {
                                        pingResponderSocket.send(new DatagramPacket(reply, reply.length, pkt.getAddress(), discoveryPort));
                                    }
                                }
                            }
                        } catch (Exception ignored) {
                        }
                    }
                });
            } catch (Exception ignored) {
            }
        }

        return getLocalInfo();
    }

    private byte[] buildBeaconBytes() {
        try {
            JSONObject beacon = new JSONObject();
            beacon.put("proto", PROTO_VERSION);
            beacon.put("deviceId", deviceId);
            beacon.put("deviceName", deviceName);
            beacon.put("platform", platform);
            beacon.put("appVersion", appVersion);
            beacon.put("tcpPort", boundTcpPort);
            beacon.put("receiveMode", true);
            return beacon.toString().getBytes(StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static void joinMulticastOnLanInterfaces(MulticastSocket ms, int port) {
        try {
            InetAddress group = InetAddress.getByName(MULTICAST_ADDR);
            boolean joinedAny = false;
            for (NetworkInterface ni : getLanNetworkInterfaces()) {
                try {
                    if (ni.supportsMulticast()) {
                        ms.joinGroup(new InetSocketAddress(group, port), ni);
                        joinedAny = true;
                    }
                } catch (Exception ignored) {
                }
            }
            if (!joinedAny) {
                //noinspection deprecation
                ms.joinGroup(group);
            }
        } catch (Exception ignored) {
        }
    }

    private void broadcastBeaconSafe() {
        if (!receiveActive || beaconSocket == null || beaconSocket.isClosed() || discoveryPort <= 0) return;
        try {
            byte[] data = buildBeaconBytes();
            if (data == null) return;

            try {
                beaconSocket.send(new DatagramPacket(data, data.length, InetAddress.getByName(MULTICAST_ADDR), discoveryPort));
            } catch (Exception ignored) {
            }
            try {
                beaconSocket.send(new DatagramPacket(data, data.length, InetAddress.getByName("255.255.255.255"), discoveryPort));
            } catch (Exception ignored) {
            }

            for (NetworkInterface ni : getLanNetworkInterfaces()) {
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress bcast = ia.getBroadcast();
                    if (bcast != null) {
                        try {
                            beaconSocket.send(new DatagramPacket(data, data.length, bcast, discoveryPort));
                        } catch (Exception ignored) {
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    public synchronized void stopReceiveMode() {
        receiveActive = false;
        if (beaconTask != null) {
            beaconTask.cancel(false);
            beaconTask = null;
        }
        for (Map.Entry<String, CompletableFuture<Boolean>> e : pendingConsents.entrySet()) {
            e.getValue().complete(false);
        }
        pendingConsents.clear();
        if (pingResponderSocket != null) {
            try {
                pingResponderSocket.close();
            } catch (Exception ignored) {
            }
            pingResponderSocket = null;
        }
        if (beaconSocket != null) {
            try {
                beaconSocket.close();
            } catch (Exception ignored) {
            }
            beaconSocket = null;
        }
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (Exception ignored) {
            }
            serverSocket = null;
            boundTcpPort = 0;
        }
    }

    public boolean respondToConsent(String transferId, boolean accepted) {
        CompletableFuture<Boolean> fut = pendingConsents.remove(transferId);
        if (fut == null) return false;
        fut.complete(accepted);
        return true;
    }

    private void handleIncomingSocket(Socket socket) {
        File currentStage = null;
        try (Socket s = socket) {
            s.setTcpNoDelay(true);
            s.setSoTimeout(65000);
            DataInputStream dis = new DataInputStream(new BufferedInputStream(s.getInputStream()));
            DataOutputStream dos = new DataOutputStream(new BufferedOutputStream(s.getOutputStream()));

            // 1. HELLO <-> HELLO_ACK
            JSONObject hello = new JSONObject(new String(readFrame(dis), StandardCharsets.UTF_8));
            if (!PROTO_VERSION.equals(hello.optString("proto")) || !hello.has("pubKeyB64")) {
                throw new IOException("Giao thức kết nối không tương thích.");
            }
            KeyPair myPair = generateEcdhP256KeyPair();
            String myPubB64 = encodeUncompressedPointBase64((ECPublicKey) myPair.getPublic());
            JSONObject ack = new JSONObject();
            ack.put("proto", PROTO_VERSION);
            ack.put("receiverId", deviceId);
            ack.put("receiverName", deviceName);
            ack.put("receiverPlatform", platform);
            ack.put("pubKeyB64", myPubB64);
            writeFrame(dos, ack.toString().getBytes(StandardCharsets.UTF_8));

            SessionSecrets secrets = deriveSessionSecrets(myPair, myPubB64, hello.getString("pubKeyB64"));

            // 2. Receive encrypted OFFER
            JSONObject offer = readEncryptedJson(dis, secrets.aesKey);
            if (!"OFFER".equals(offer.optString("type"))) {
                throw new IOException("Đề nghị truyền dữ liệu không hợp lệ.");
            }
            JSONArray rawItems = offer.getJSONArray("items");
            if (rawItems.length() == 0) throw new IOException("Không có tệp nào được gửi.");

            List<JSONObject> items = new ArrayList<>();
            long totalBytes = 0;
            JSONArray consentItems = new JSONArray();
            for (int i = 0; i < rawItems.length(); i++) {
                JSONObject it = rawItems.getJSONObject(i);
                String safeName = sanitizeInboundFileName(it.getString("fileName"), it.getString("category"));
                it.put("safeName", safeName);
                long sz = it.optLong("sizeBytes", 0);
                totalBytes += sz;
                items.add(it);
                JSONObject ci = new JSONObject();
                ci.put("itemId", it.getString("itemId"));
                ci.put("category", it.getString("category"));
                ci.put("fileName", safeName);
                ci.put("sizeBytes", sz);
                consentItems.put(ci);
            }

            // 3. Explicit Receiver Consent — NEVER auto-accept!
            String transferId = offer.optString("transferId", "tr-" + System.currentTimeMillis());
            CompletableFuture<Boolean> consentFuture = new CompletableFuture<>();
            pendingConsents.put(transferId, consentFuture);

            JSONObject consentReq = new JSONObject();
            consentReq.put("transferId", transferId);
            consentReq.put("sasCode", secrets.sasCode);
            consentReq.put("senderName", offer.optString("senderName", hello.optString("senderName", "Thiết bị")));
            consentReq.put("senderPlatform", offer.optString("senderPlatform", hello.optString("senderPlatform", "unknown")));
            consentReq.put("senderIp", s.getInetAddress().getHostAddress());
            consentReq.put("totalBytes", totalBytes);
            consentReq.put("items", consentItems);
            listener.onConsentRequest(consentReq);

            boolean accepted;
            try {
                accepted = Boolean.TRUE.equals(consentFuture.get(60, TimeUnit.SECONDS));
            } catch (Exception e) {
                accepted = false;
            } finally {
                pendingConsents.remove(transferId);
            }

            JSONObject consentReply = new JSONObject();
            consentReply.put("type", "CONSENT");
            consentReply.put("transferId", transferId);
            consentReply.put("accepted", accepted);
            consentReply.put("reason", accepted ? "OK" : "Người nhận đã từ chối kết nối.");
            writeEncryptedJson(dos, secrets.aesKey, consentReply);
            if (!accepted) return;

            // 4. Receive files via encrypted 64 KB chunks + verify SHA-256
            long transferredTotal = 0;
            JSONArray receivedList = new JSONArray();
            for (int idx = 0; idx < items.size(); idx++) {
                JSONObject expected = items.get(idx);
                String itemId = expected.getString("itemId");
                String safeName = expected.getString("safeName");
                String category = expected.getString("category");

                JSONObject startMsg = readEncryptedJson(dis, secrets.aesKey);
                if (!"FILE_START".equals(startMsg.optString("type")) || !itemId.equals(startMsg.optString("itemId"))) {
                    throw new IOException("Thứ tự tệp không khớp.");
                }

                currentStage = new File(stagingDir, "stage-" + System.nanoTime() + ".tmp");
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long fileBytes = 0;

                try (FileOutputStream fos = new FileOutputStream(currentStage)) {
                    while (true) {
                        byte[] plain = decryptFrame(secrets.aesKey, readFrame(dis));
                        byte kind = plain[0];
                        if (kind == FRAME_KIND_CHUNK) {
                            int len = plain.length - 1;
                            fos.write(plain, 1, len);
                            md.update(plain, 1, len);
                            fileBytes += len;
                            transferredTotal += len;

                            JSONObject prog = new JSONObject();
                            prog.put("direction", "receive");
                            prog.put("transferId", transferId);
                            prog.put("currentFile", safeName);
                            prog.put("fileIndex", idx + 1);
                            prog.put("totalFiles", items.size());
                            prog.put("transferredBytes", transferredTotal);
                            prog.put("totalBytes", totalBytes);
                            prog.put("percent", totalBytes > 0 ? Math.min(100, (int) ((transferredTotal * 100L) / totalBytes)) : 100);
                            listener.onTransferProgress(prog);
                        } else if (kind == FRAME_KIND_JSON) {
                            JSONObject ctrl = new JSONObject(new String(plain, 1, plain.length - 1, StandardCharsets.UTF_8));
                            if ("FILE_END".equals(ctrl.optString("type")) && itemId.equals(ctrl.optString("itemId"))) {
                                break;
                            }
                            throw new IOException("Tín hiệu kết thúc tệp không hợp lệ.");
                        }
                    }
                    fos.flush();
                    fos.getFD().sync();
                }

                String actualSha = bytesToHex(md.digest());
                String expectedSha = expected.optString("sha256", "").toLowerCase(Locale.US);
                long expectedSize = expected.optLong("sizeBytes", -1);
                if (!actualSha.equals(expectedSha) || fileBytes != expectedSize) {
                    //noinspection ResultOfMethodCallIgnored
                    currentStage.delete();
                    currentStage = null;
                    JSONObject nack = new JSONObject();
                    nack.put("type", "FILE_ACK");
                    nack.put("itemId", itemId);
                    nack.put("ok", false);
                    nack.put("error", "Mã kiểm tra toàn vẹn SHA-256 không khớp!");
                    writeEncryptedJson(dos, secrets.aesKey, nack);
                    throw new IOException("Lỗi toàn vẹn SHA-256 cho tệp " + safeName);
                }

                File targetDir = "report".equals(category) ? reportsVaultDir : photosVaultDir;
                File identicalExisting = findIdenticalFileInDir(targetDir, safeName, actualSha);
                File finalFile;
                boolean renamed = false;
                boolean duplicateSkipped = false;
                if (identicalExisting != null) {
                    // Exact duplicate (same filename + identical SHA-256) — preserve existing file, skip redundant copy
                    //noinspection ResultOfMethodCallIgnored
                    currentStage.delete();
                    currentStage = null;
                    finalFile = identicalExisting;
                    duplicateSkipped = true;
                } else {
                    finalFile = resolveNonOverwriteFile(targetDir, safeName);
                    renamed = !finalFile.getName().equals(safeName);
                    if (!currentStage.renameTo(finalFile)) {
                        throw new IOException("Không thể lưu tệp đã xác minh vào thư mục đích.");
                    }
                    currentStage = null;
                }

                JSONObject record = new JSONObject();
                record.put("itemId", itemId);
                record.put("category", category);
                record.put("fileName", finalFile.getName());
                JSONObject meta = expected.optJSONObject("metadata");
                record.put("originalName", meta != null ? meta.optString("originalName", safeName) : safeName);
                record.put("filePath", finalFile.getAbsolutePath());
                record.put("mimeType", expected.optString("mimeType", "application/octet-stream"));
                record.put("sizeBytes", fileBytes);
                record.put("sha256", actualSha);
                record.put("duplicateRenamed", renamed);
                record.put("duplicateSkipped", duplicateSkipped);
                record.put("senderName", offer.optString("senderName", ""));
                record.put("senderPlatform", offer.optString("senderPlatform", ""));
                record.put("metadata", meta != null ? meta : new JSONObject());
                record.put("receivedAt", System.currentTimeMillis());

                listener.onItemReceived(record);
                receivedList.put(record);

                JSONObject fileAck = new JSONObject();
                fileAck.put("type", "FILE_ACK");
                fileAck.put("itemId", itemId);
                fileAck.put("ok", true);
                fileAck.put("verifiedSha256", actualSha);
                fileAck.put("savedFileName", finalFile.getName());
                fileAck.put("duplicateRenamed", renamed);
                fileAck.put("duplicateSkipped", duplicateSkipped);
                writeEncryptedJson(dos, secrets.aesKey, fileAck);
            }

            JSONObject comp = readEncryptedJson(dis, secrets.aesKey);
            if ("COMPLETE".equals(comp.optString("type"))) {
                JSONObject compAck = new JSONObject();
                compAck.put("type", "COMPLETE_ACK");
                compAck.put("ok", true);
                writeEncryptedJson(dos, secrets.aesKey, compAck);
            }

            JSONObject summary = new JSONObject();
            summary.put("direction", "receive");
            summary.put("transferId", transferId);
            summary.put("sasCode", secrets.sasCode);
            summary.put("senderName", offer.optString("senderName", ""));
            summary.put("totalBytes", transferredTotal);
            summary.put("items", receivedList);
            listener.onTransferComplete(summary);
        } catch (Exception e) {
            if (currentStage != null && currentStage.exists()) {
                //noinspection ResultOfMethodCallIgnored
                currentStage.delete();
            }
            listener.onTransferError("receive", e.getMessage() != null ? e.getMessage() : "Lỗi nhận dữ liệu.");
        }
    }

    /* ==================== DISCOVERY ==================== */

    public synchronized void startDiscovery() throws IOException {
        if (discoveryActive) return;
        discoveryActive = true;
        MulticastSocket ms = new MulticastSocket(null);
        ms.setReuseAddress(true);
        ms.setBroadcast(true);
        ms.bind(new InetSocketAddress(discoveryPort));
        joinMulticastOnLanInterfaces(ms, discoveryPort);
        this.discoverSocket = ms;

        ioPool.execute(() -> {
            byte[] buf = new byte[4096];
            while (discoveryActive && discoverSocket != null && !discoverSocket.isClosed()) {
                try {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    discoverSocket.receive(pkt);
                    String txt = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                    JSONObject data = new JSONObject(txt);
                    if (!PROTO_VERSION.equals(data.optString("proto"))
                            || !data.optBoolean("receiveMode", false)
                            || deviceId.equals(data.optString("deviceId"))) {
                        continue;
                    }
                    JSONObject peer = new JSONObject();
                    peer.put("deviceId", data.getString("deviceId"));
                    peer.put("deviceName", data.optString("deviceName", "Unknown"));
                    peer.put("platform", data.optString("platform", "android"));
                    peer.put("appVersion", data.optString("appVersion", ""));
                    peer.put("ip", pkt.getAddress().getHostAddress());
                    peer.put("tcpPort", data.optInt("tcpPort", DEFAULT_TCP_PORT));
                    peer.put("lastSeenAt", System.currentTimeMillis());
                    discoveredPeers.put(peer.getString("deviceId"), peer);
                    listener.onPeersUpdated(getDiscoveredPeers());
                } catch (Exception ignored) {
                }
            }
        });

        if (discoveryPort > 0) {
            if (pingTask != null) {
                pingTask.cancel(false);
            }
            pingTask = scheduler.scheduleAtFixedRate(this::sendDiscoveryPingSafe, 150, 1500, TimeUnit.MILLISECONDS);
        }
    }

    private void sendDiscoveryPingSafe() {
        if (!discoveryActive || discoverSocket == null || discoverSocket.isClosed() || discoveryPort <= 0) return;
        try {
            JSONObject ping = new JSONObject();
            ping.put("proto", PROTO_VERSION);
            ping.put("type", "PING");
            ping.put("deviceId", deviceId);
            ping.put("platform", platform);
            byte[] data = ping.toString().getBytes(StandardCharsets.UTF_8);

            Set<String> targets = new HashSet<>();
            targets.add(MULTICAST_ADDR);
            targets.add("255.255.255.255");
            // Common Mobile Hotspot host gateway IPs (Android Hotspot, Windows Hotspot, iOS Hotspot)
            targets.add("192.168.43.1");
            targets.add("192.168.137.1");
            targets.add("172.20.10.1");

            for (NetworkInterface ni : getLanNetworkInterfaces()) {
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress bcast = ia.getBroadcast();
                    if (bcast != null && bcast.getHostAddress() != null) {
                        targets.add(bcast.getHostAddress());
                    }
                    InetAddress addr = ia.getAddress();
                    if (addr != null && !addr.isLoopbackAddress() && addr.getAddress().length == 4) {
                        byte[] raw = addr.getAddress();
                        // Probe detected subnet .1 gateway (handles dynamic Android 12+ Hotspot subnets!)
                        String gw = (raw[0] & 0xff) + "." + (raw[1] & 0xff) + "." + (raw[2] & 0xff) + ".1";
                        targets.add(gw);
                    }
                }
            }

            for (String ip : targets) {
                try {
                    discoverSocket.send(new DatagramPacket(data, data.length, InetAddress.getByName(ip), discoveryPort));
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        }
    }

    public synchronized void stopDiscovery() {
        discoveryActive = false;
        if (pingTask != null) {
            pingTask.cancel(false);
            pingTask = null;
        }
        if (discoverSocket != null) {
            try {
                discoverSocket.close();
            } catch (Exception ignored) {
            }
            discoverSocket = null;
        }
        discoveredPeers.clear();
    }

    public List<JSONObject> getDiscoveredPeers() {
        long now = System.currentTimeMillis();
        List<JSONObject> active = new ArrayList<>();
        for (Map.Entry<String, JSONObject> e : discoveredPeers.entrySet()) {
            if (now - e.getValue().optLong("lastSeenAt", 0) <= 6000) {
                active.add(e.getValue());
            } else {
                discoveredPeers.remove(e.getKey());
            }
        }
        return active;
    }

    /* ==================== SEND FILES ==================== */

    public JSONObject sendItems(String targetIp, int targetPort, List<SendItem> items) throws Exception {
        if (items == null || items.isEmpty()) {
            throw new IOException("Vui lòng chọn ít nhất 1 tệp để chia sẻ.");
        }

        long totalBytes = 0;
        JSONArray offerItems = new JSONArray();
        for (int i = 0; i < items.size(); i++) {
            SendItem it = items.get(i);
            if (it.file == null || !it.file.exists()) {
                throw new IOException("Không tìm thấy tệp cần gửi: " + it.fileName);
            }
            if (it.itemId == null) it.itemId = "item-" + (i + 1);
            it.fileName = sanitizeInboundFileName(it.fileName != null ? it.fileName : it.file.getName(), it.category);
            if (it.sha256 == null || it.sha256.isEmpty()) {
                it.sha256 = sha256File(it.file);
            }
            long sz = it.file.length();
            totalBytes += sz;

            JSONObject obj = new JSONObject();
            obj.put("itemId", it.itemId);
            obj.put("category", it.category);
            obj.put("fileName", it.fileName);
            obj.put("mimeType", it.mimeType != null ? it.mimeType : "application/octet-stream");
            obj.put("sizeBytes", sz);
            obj.put("sha256", it.sha256);
            obj.put("metadata", it.metadata != null ? it.metadata : new JSONObject());
            offerItems.put(obj);
        }

        String transferId = "tr-" + System.currentTimeMillis();
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(targetIp, targetPort), 15000);
            socket.setTcpNoDelay(true);
            socket.setSoTimeout(65000);

            DataInputStream dis = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
            DataOutputStream dos = new DataOutputStream(new BufferedOutputStream(socket.getOutputStream()));

            // 1. ECDH P-256 HELLO <-> HELLO_ACK
            KeyPair myPair = generateEcdhP256KeyPair();
            String myPubB64 = encodeUncompressedPointBase64((ECPublicKey) myPair.getPublic());
            JSONObject hello = new JSONObject();
            hello.put("proto", PROTO_VERSION);
            hello.put("senderId", deviceId);
            hello.put("senderName", deviceName);
            hello.put("senderPlatform", platform);
            hello.put("pubKeyB64", myPubB64);
            writeFrame(dos, hello.toString().getBytes(StandardCharsets.UTF_8));

            JSONObject ack = new JSONObject(new String(readFrame(dis), StandardCharsets.UTF_8));
            if (!PROTO_VERSION.equals(ack.optString("proto")) || !ack.has("pubKeyB64")) {
                throw new IOException("Thiết bị nhận phản hồi không hợp lệ.");
            }
            SessionSecrets secrets = deriveSessionSecrets(myPair, myPubB64, ack.getString("pubKeyB64"));

            // 2. Encrypted OFFER -> wait for Consent
            JSONObject waitInfo = new JSONObject();
            waitInfo.put("transferId", transferId);
            waitInfo.put("sasCode", secrets.sasCode);
            waitInfo.put("receiverName", ack.optString("receiverName", targetIp));
            waitInfo.put("receiverPlatform", ack.optString("receiverPlatform", "unknown"));
            waitInfo.put("totalFiles", items.size());
            waitInfo.put("totalBytes", totalBytes);
            listener.onSendAwaitingConsent(waitInfo);

            JSONObject offer = new JSONObject();
            offer.put("type", "OFFER");
            offer.put("transferId", transferId);
            offer.put("sasCode", secrets.sasCode);
            offer.put("senderName", deviceName);
            offer.put("senderPlatform", platform);
            offer.put("items", offerItems);
            writeEncryptedJson(dos, secrets.aesKey, offer);

            JSONObject consent = readEncryptedJson(dis, secrets.aesKey);
            if (!"CONSENT".equals(consent.optString("type")) || !consent.optBoolean("accepted", false)) {
                throw new IOException(consent.optString("reason", "Thiết bị nhận đã từ chối."));
            }

            // 3. Stream encrypted 64 KB chunks
            long transferredTotal = 0;
            JSONArray sentItems = new JSONArray();
            byte[] buf = new byte[CHUNK_SIZE];

            for (int idx = 0; idx < items.size(); idx++) {
                SendItem it = items.get(idx);
                JSONObject startMsg = new JSONObject();
                startMsg.put("type", "FILE_START");
                startMsg.put("itemId", it.itemId);
                writeEncryptedJson(dos, secrets.aesKey, startMsg);

                try (FileInputStream fis = new FileInputStream(it.file)) {
                    int n;
                    while ((n = fis.read(buf)) > 0) {
                        writeFrame(dos, encryptFrame(secrets.aesKey, FRAME_KIND_CHUNK, buf, n));
                        transferredTotal += n;
                        JSONObject prog = new JSONObject();
                        prog.put("direction", "send");
                        prog.put("transferId", transferId);
                        prog.put("currentFile", it.fileName);
                        prog.put("fileIndex", idx + 1);
                        prog.put("totalFiles", items.size());
                        prog.put("transferredBytes", transferredTotal);
                        prog.put("totalBytes", totalBytes);
                        prog.put("percent", totalBytes > 0 ? Math.min(100, (int) ((transferredTotal * 100L) / totalBytes)) : 100);
                        listener.onTransferProgress(prog);
                    }
                }

                JSONObject endMsg = new JSONObject();
                endMsg.put("type", "FILE_END");
                endMsg.put("itemId", it.itemId);
                writeEncryptedJson(dos, secrets.aesKey, endMsg);

                JSONObject fileAck = readEncryptedJson(dis, secrets.aesKey);
                if (!"FILE_ACK".equals(fileAck.optString("type"))
                        || !fileAck.optBoolean("ok", false)
                        || !it.sha256.equals(fileAck.optString("verifiedSha256"))) {
                    throw new IOException(fileAck.optString("error", "Xác minh SHA-256 thất bại cho " + it.fileName));
                }

                JSONObject resItem = new JSONObject();
                resItem.put("itemId", it.itemId);
                resItem.put("fileName", it.fileName);
                resItem.put("savedFileName", fileAck.optString("savedFileName", it.fileName));
                resItem.put("sha256", fileAck.getString("verifiedSha256"));
                resItem.put("duplicateRenamed", fileAck.optBoolean("duplicateRenamed", false));
                resItem.put("duplicateSkipped", fileAck.optBoolean("duplicateSkipped", false));
                resItem.put("sizeBytes", it.file.length());
                sentItems.put(resItem);
            }

            JSONObject complete = new JSONObject();
            complete.put("type", "COMPLETE");
            complete.put("transferId", transferId);
            writeEncryptedJson(dos, secrets.aesKey, complete);
            try {
                readEncryptedJson(dis, secrets.aesKey);
            } catch (Exception ignored) {
            }

            JSONObject summary = new JSONObject();
            summary.put("ok", true);
            summary.put("direction", "send");
            summary.put("transferId", transferId);
            summary.put("sasCode", secrets.sasCode);
            summary.put("receiverName", ack.optString("receiverName", targetIp));
            summary.put("totalBytes", transferredTotal);
            summary.put("items", sentItems);
            listener.onTransferComplete(summary);
            return summary;
        } catch (Exception e) {
            listener.onTransferError("send", e.getMessage() != null ? e.getMessage() : "Truyền dữ liệu thất bại.");
            throw e;
        }
    }

    private void writeEncryptedJson(DataOutputStream dos, byte[] aesKey, JSONObject obj) throws Exception {
        byte[] jsonBytes = obj.toString().getBytes(StandardCharsets.UTF_8);
        writeFrame(dos, encryptFrame(aesKey, FRAME_KIND_JSON, jsonBytes, jsonBytes.length));
    }

    private JSONObject readEncryptedJson(DataInputStream dis, byte[] aesKey) throws Exception {
        byte[] plain = decryptFrame(aesKey, readFrame(dis));
        if (plain[0] != FRAME_KIND_JSON) {
            throw new IOException("Nhận sai khung điều khiển.");
        }
        return new JSONObject(new String(plain, 1, plain.length - 1, StandardCharsets.UTF_8));
    }

    public void shutdown() {
        stopDiscovery();
        stopReceiveMode();
        scheduler.shutdownNow();
        ioPool.shutdownNow();
    }
}
