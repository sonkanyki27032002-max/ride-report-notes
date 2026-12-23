package com.sungroup.ridereportnotes;

import com.sungroup.ridereportnotes.lan.LanShareProtocol;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Verifies the unified RRN-LAN-V1 P2P protocol across ALL Android transfer directions:
 *   1. Android Java <-> Android Java (multi-file Word/Excel/PDF + original photo + SHA-256 + duplicate non-overwrite + consent reject + security)
 *   2. Android Java -> Windows Desktop Node (live TCP ECDH P-256 + HKDF-SHA256 + AES-256-GCM + SAS + SHA-256 interop)
 *   3. Windows Desktop Node -> Android Java (live TCP ECDH P-256 + HKDF-SHA256 + AES-256-GCM + SAS + SHA-256 interop)
 */
public class LanShareProtocolTest {

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private File writeBytes(File dir, String name, byte[] data) throws IOException {
        File f = new File(dir, name);
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(data);
        }
        return f;
    }

    private byte[] makeFakeJpeg(int size, long seed) {
        byte[] buf = new byte[size];
        new Random(seed).nextBytes(buf);
        buf[0] = (byte) 0xFF;
        buf[1] = (byte) 0xD8;
        buf[2] = (byte) 0xFF;
        buf[3] = (byte) 0xE1;
        buf[size - 2] = (byte) 0xFF;
        buf[size - 1] = (byte) 0xD9;
        return buf;
    }

    private byte[] makeFakeXlsx(String label) {
        byte[] pk = new byte[]{0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00};
        byte[] body = ("xl/worksheets/sheet1.xml::<sheet name=\"" + label + "\"/>").getBytes(StandardCharsets.UTF_8);
        byte[] out = new byte[pk.length + body.length];
        System.arraycopy(pk, 0, out, 0, pk.length);
        System.arraycopy(body, 0, out, pk.length, body.length);
        return out;
    }

    private File locateNodeInteropHelper() {
        File userDir = new File(System.getProperty("user.dir"));
        File[] candidates = new File[]{
                new File(userDir, "../../../desktop-app/tests/lanInteropHelper.cjs"),
                new File(userDir, "../../desktop-app/tests/lanInteropHelper.cjs"),
                new File("E:\\app\\report and run\\desktop-app\\tests\\lanInteropHelper.cjs")
        };
        for (File c : candidates) {
            if (c.exists()) return c;
        }
        throw new IllegalStateException("lanInteropHelper.cjs not found from " + userDir.getAbsolutePath());
    }

    @Test
    public void testAndroidToAndroid_MultiFile_DuplicateNonOverwrite_ConsentReject_AndSecurity() throws Exception {
        File srcDir = tmp.newFolder("a2a-src");
        File docFile = writeBytes(srcDir, "BaoCao_A2A.doc", "<html><body>Bao cao Android</body></html>".getBytes(StandardCharsets.UTF_8));
        File xlsxFile = writeBytes(srcDir, "BaoCao_A2A.xlsx", makeFakeXlsx("AndroidSheet"));
        File pdfFile = writeBytes(srcDir, "BienBan_A2A.pdf", "%PDF-1.4\nAndroid PDF\n%%EOF\n".getBytes(StandardCharsets.UTF_8));
        File photoFile = writeBytes(srcDir, "IMG_ANDROID_01.jpg", makeFakeJpeg(128_500, 42L));

        String docHash = LanShareProtocol.sha256File(docFile);
        String xlsxHash = LanShareProtocol.sha256File(xlsxFile);
        String pdfHash = LanShareProtocol.sha256File(pdfFile);
        String photoHash = LanShareProtocol.sha256File(photoFile);

        File rxReports = tmp.newFolder("a2a-rx-reports");
        File rxPhotos = tmp.newFolder("a2a-rx-photos");
        File rxStage = tmp.newFolder("a2a-rx-stage");

        List<JSONObject> receivedItems = new CopyOnWriteArrayList<>();
        AtomicReference<String> rxSasRef = new AtomicReference<>();
        AtomicReference<String> txSasRef = new AtomicReference<>();
        AtomicReference<Boolean> acceptFlag = new AtomicReference<>(Boolean.TRUE);
        AtomicReference<LanShareProtocol> rxRef = new AtomicReference<>();

        LanShareProtocol receiver = new LanShareProtocol(
                "Android-Pixel-RX",
                "android",
                "2.3.0",
                rxReports,
                rxPhotos,
                rxStage,
                0,
                0,
                new LanShareProtocol.EventListener() {
                    @Override public void onPeersUpdated(List<JSONObject> peers) {}
                    @Override public void onConsentRequest(JSONObject request) {
                        rxSasRef.set(request.optString("sasCode"));
                        rxRef.get().respondToConsent(request.optString("transferId"), Boolean.TRUE.equals(acceptFlag.get()));
                    }
                    @Override public void onSendAwaitingConsent(JSONObject info) {}
                    @Override public void onTransferProgress(JSONObject progress) {}
                    @Override public void onItemReceived(JSONObject itemRecord) {
                        receivedItems.add(itemRecord);
                    }
                    @Override public void onTransferComplete(JSONObject summary) {}
                    @Override public void onTransferError(String direction, String message) {}
                }
        );
        rxRef.set(receiver);

        LanShareProtocol sender = new LanShareProtocol(
                "Android-Galaxy-TX",
                "android",
                "2.3.0",
                tmp.newFolder("a2a-tx-reports"),
                tmp.newFolder("a2a-tx-photos"),
                tmp.newFolder("a2a-tx-stage"),
                0,
                0,
                new LanShareProtocol.EventListener() {
                    @Override public void onPeersUpdated(List<JSONObject> peers) {}
                    @Override public void onConsentRequest(JSONObject request) {}
                    @Override public void onSendAwaitingConsent(JSONObject info) {
                        txSasRef.set(info.optString("sasCode"));
                    }
                    @Override public void onTransferProgress(JSONObject progress) {}
                    @Override public void onItemReceived(JSONObject itemRecord) {}
                    @Override public void onTransferComplete(JSONObject summary) {}
                    @Override public void onTransferError(String direction, String message) {}
                }
        );

        try {
            receiver.startReceiveMode();
            int port = receiver.getBoundTcpPort();
            assertTrue(port > 0);

            List<LanShareProtocol.SendItem> batch = new ArrayList<>();
            batch.add(makeItem("r1", "report", docFile, "BaoCao_A2A.doc", "application/msword", null));
            batch.add(makeItem("r2", "report", xlsxFile, "BaoCao_A2A.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", null));
            batch.add(makeItem("r3", "report", pdfFile, "BienBan_A2A.pdf", "application/pdf", null));
            JSONObject photoMeta = new JSONObject();
            photoMeta.put("originalName", "IMG_ANDROID_01.jpg");
            photoMeta.put("capturedAt", 1797220555000L);
            photoMeta.put("width", 4000);
            photoMeta.put("height", 3000);
            photoMeta.put("caption", "Ảnh gốc Android");
            batch.add(makeItem("p1", "unclassified_photo", photoFile, "IMG_ANDROID_01.jpg", "image/jpeg", photoMeta));

            JSONObject summary = sender.sendItems("127.0.0.1", port, batch);
            assertTrue(summary.getBoolean("ok"));
            assertNotNull(txSasRef.get());
            assertEquals(6, txSasRef.get().length());
            assertEquals(txSasRef.get(), rxSasRef.get());
            assertEquals(4, receivedItems.size());

            assertEquals(docHash, LanShareProtocol.sha256File(new File(receivedItems.get(0).getString("filePath"))));
            assertEquals(xlsxHash, LanShareProtocol.sha256File(new File(receivedItems.get(1).getString("filePath"))));
            assertEquals(pdfHash, LanShareProtocol.sha256File(new File(receivedItems.get(2).getString("filePath"))));
            assertEquals(photoHash, LanShareProtocol.sha256File(new File(receivedItems.get(3).getString("filePath"))));
            assertEquals(1797220555000L, receivedItems.get(3).getJSONObject("metadata").getLong("capturedAt"));
            assertEquals("Ảnh gốc Android", receivedItems.get(3).getJSONObject("metadata").getString("caption"));

            // Duplicate filename MUST be renamed ("BaoCao_A2A (1).xlsx") and NEVER overwrite
            File xlsxV2 = writeBytes(srcDir, "BaoCao_A2A_v2.xlsx", makeFakeXlsx("AndroidSheet-V2"));
            String xlsxV2Hash = LanShareProtocol.sha256File(xlsxV2);
            JSONObject dupSummary = sender.sendItems(
                    "127.0.0.1",
                    port,
                    Collections.singletonList(makeItem("r-dup", "report", xlsxV2, "BaoCao_A2A.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", null))
            );
            JSONObject dupItem = dupSummary.getJSONArray("items").getJSONObject(0);
            assertEquals("BaoCao_A2A (1).xlsx", dupItem.getString("savedFileName"));
            assertTrue(dupItem.getBoolean("duplicateRenamed"));
            assertEquals(xlsxHash, LanShareProtocol.sha256File(new File(rxReports, "BaoCao_A2A.xlsx")));
            assertEquals(xlsxV2Hash, LanShareProtocol.sha256File(new File(rxReports, "BaoCao_A2A (1).xlsx")));

            // Anti-duplication: sending EXACT same filename + IDENTICAL SHA-256 skips creating redundant copy
            JSONObject exactDupSummary = sender.sendItems(
                    "127.0.0.1",
                    port,
                    Collections.singletonList(makeItem("r-exact-dup", "report", xlsxFile, "BaoCao_A2A.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", null))
            );
            JSONObject exactDupItem = exactDupSummary.getJSONArray("items").getJSONObject(0);
            assertEquals("BaoCao_A2A.xlsx", exactDupItem.getString("savedFileName"));
            assertTrue(exactDupItem.getBoolean("duplicateSkipped"));
            assertFalse(new File(rxReports, "BaoCao_A2A (2).xlsx").exists());

            // Explicit consent rejection MUST abort transfer
            acceptFlag.set(Boolean.FALSE);
            int beforeCount = receivedItems.size();
            try {
                sender.sendItems(
                        "127.0.0.1",
                        port,
                        Collections.singletonList(makeItem("r-rej", "report", pdfFile, "Rejected.pdf", "application/pdf", null))
                );
                fail("Expected consent rejection to throw");
            } catch (IOException expected) {
                assertTrue(expected.getMessage().toLowerCase().contains("từ chối"));
            }
            assertEquals(beforeCount, receivedItems.size());
            assertFalse(new File(rxReports, "Rejected.pdf").exists());

            // Security checks: Path traversal & disallowed extensions
            assertEquals("clean.pdf", LanShareProtocol.sanitizeInboundFileName("../../../etc/clean.pdf", "report"));
            try {
                LanShareProtocol.sanitizeInboundFileName("payload.apk", "report");
                fail("Expected disallowed extension to throw");
            } catch (IOException expected) {
                assertTrue(expected.getMessage().contains("không được phép"));
            }
        } finally {
            sender.shutdown();
            receiver.shutdown();
        }
    }

    @Test
    public void testCrossPlatform_AndroidJava_To_WindowsNode_LiveTcpInterop() throws Exception {
        File workDir = tmp.newFolder("java-to-node");
        File helper = locateNodeInteropHelper();

        ProcessBuilder pb = new ProcessBuilder("node", helper.getAbsolutePath(), "receive", workDir.getAbsolutePath());
        pb.redirectErrorStream(false);
        Process nodeProc = pb.start();

        try (BufferedReader br = new BufferedReader(new InputStreamReader(nodeProc.getInputStream(), StandardCharsets.UTF_8))) {
            String readyLine = br.readLine();
            assertNotNull("Node receiver failed to emit ready JSON", readyLine);
            JSONObject ready = new JSONObject(readyLine);
            assertEquals("ready", ready.getString("event"));
            int nodePort = ready.getInt("port");

            File srcDir = tmp.newFolder("java-tx-src");
            File xlsxFile = writeBytes(srcDir, "AndroidToWin.xlsx", makeFakeXlsx("FromAndroidToWindows"));
            File pdfFile = writeBytes(srcDir, "AndroidToWin.pdf", "%PDF-1.4\nAndroid->Windows\n%%EOF\n".getBytes(StandardCharsets.UTF_8));
            File photoFile = writeBytes(srcDir, "IMG_FROM_ANDROID.jpg", makeFakeJpeg(95_123, 99L));

            String xlsxHash = LanShareProtocol.sha256File(xlsxFile);
            String pdfHash = LanShareProtocol.sha256File(pdfFile);
            String photoHash = LanShareProtocol.sha256File(photoFile);

            AtomicReference<String> javaSas = new AtomicReference<>();
            LanShareProtocol javaSender = new LanShareProtocol(
                    "Android-Field-Phone",
                    "android",
                    "2.3.0",
                    tmp.newFolder("jtx-r"),
                    tmp.newFolder("jtx-p"),
                    tmp.newFolder("jtx-s"),
                    0,
                    0,
                    new LanShareProtocol.EventListener() {
                        @Override public void onPeersUpdated(List<JSONObject> peers) {}
                        @Override public void onConsentRequest(JSONObject request) {}
                        @Override public void onSendAwaitingConsent(JSONObject info) {
                            javaSas.set(info.optString("sasCode"));
                        }
                        @Override public void onTransferProgress(JSONObject progress) {}
                        @Override public void onItemReceived(JSONObject itemRecord) {}
                        @Override public void onTransferComplete(JSONObject summary) {}
                        @Override public void onTransferError(String direction, String message) {}
                    }
            );

            try {
                List<LanShareProtocol.SendItem> items = new ArrayList<>();
                items.add(makeItem("j1", "report", xlsxFile, "AndroidToWin.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", null));
                items.add(makeItem("j2", "report", pdfFile, "AndroidToWin.pdf", "application/pdf", null));
                JSONObject meta = new JSONObject();
                meta.put("originalName", "IMG_FROM_ANDROID.jpg");
                meta.put("capturedAt", 1797220777000L);
                meta.put("width", 4032);
                meta.put("height", 3024);
                items.add(makeItem("j3", "unclassified_photo", photoFile, "IMG_FROM_ANDROID.jpg", "image/jpeg", meta));

                JSONObject sent = javaSender.sendItems("127.0.0.1", nodePort, items);
                assertTrue(sent.getBoolean("ok"));

                String consentLine = br.readLine();
                JSONObject consentEv = new JSONObject(consentLine);
                assertEquals("consent", consentEv.getString("event"));
                assertEquals("SAS must match identically between Android Java & Windows Node", javaSas.get(), consentEv.getString("sasCode"));

                String compLine = br.readLine();
                JSONObject compEv = new JSONObject(compLine);
                assertEquals("complete", compEv.getString("event"));
                JSONArray rxItems = compEv.getJSONArray("items");
                assertEquals(3, rxItems.length());

                assertEquals(xlsxHash, LanShareProtocol.sha256File(new File(rxItems.getJSONObject(0).getString("filePath"))));
                assertEquals(pdfHash, LanShareProtocol.sha256File(new File(rxItems.getJSONObject(1).getString("filePath"))));
                assertEquals(photoHash, LanShareProtocol.sha256File(new File(rxItems.getJSONObject(2).getString("filePath"))));
                assertEquals(1797220777000L, rxItems.getJSONObject(2).getJSONObject("metadata").getLong("capturedAt"));
            } finally {
                javaSender.shutdown();
            }
            assertTrue(nodeProc.waitFor(10, TimeUnit.SECONDS));
            assertEquals(0, nodeProc.exitValue());
        } finally {
            nodeProc.destroyForcibly();
        }
    }

    @Test
    public void testCrossPlatform_WindowsNode_To_AndroidJava_LiveTcpInterop() throws Exception {
        File workDir = tmp.newFolder("node-to-java");
        File helper = locateNodeInteropHelper();

        File srcDir = tmp.newFolder("node-tx-src");
        File docFile = writeBytes(srcDir, "WinToAndroid.docx", makeFakeXlsx("WordFromWindows"));
        File xlsxFile = writeBytes(srcDir, "WinToAndroid.xlsx", makeFakeXlsx("ExcelFromWindows"));
        File photoFile = writeBytes(srcDir, "IMG_FROM_WIN.jpg", makeFakeJpeg(140_000, 123L));

        String docHash = LanShareProtocol.sha256File(docFile);
        String xlsxHash = LanShareProtocol.sha256File(xlsxFile);
        String photoHash = LanShareProtocol.sha256File(photoFile);

        JSONArray itemsJson = new JSONArray();
        itemsJson.put(new JSONObject()
                .put("itemId", "w1")
                .put("category", "report")
                .put("filePath", docFile.getAbsolutePath())
                .put("fileName", "WinToAndroid.docx")
                .put("mimeType", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
        itemsJson.put(new JSONObject()
                .put("itemId", "w2")
                .put("category", "report")
                .put("filePath", xlsxFile.getAbsolutePath())
                .put("fileName", "WinToAndroid.xlsx")
                .put("mimeType", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
        itemsJson.put(new JSONObject()
                .put("itemId", "w3")
                .put("category", "unclassified_photo")
                .put("filePath", photoFile.getAbsolutePath())
                .put("fileName", "IMG_FROM_WIN.jpg")
                .put("mimeType", "image/jpeg")
                .put("metadata", new JSONObject()
                        .put("originalName", "IMG_FROM_WIN.jpg")
                        .put("capturedAt", 1797220888000L)
                        .put("width", 2048)
                        .put("height", 1536)
                        .put("caption", "Gửi từ Windows Desktop")));

        File itemsManifest = new File(workDir, "items.json");
        Files.write(itemsManifest.toPath(), itemsJson.toString().getBytes(StandardCharsets.UTF_8));

        List<JSONObject> javaReceived = new CopyOnWriteArrayList<>();
        AtomicReference<String> javaRxSas = new AtomicReference<>();
        CountDownLatch rxDone = new CountDownLatch(1);
        AtomicReference<LanShareProtocol> javaRxRef = new AtomicReference<>();

        LanShareProtocol javaReceiver = new LanShareProtocol(
                "Android-Tablet-RX",
                "android",
                "2.3.0",
                tmp.newFolder("jrx-r"),
                tmp.newFolder("jrx-p"),
                tmp.newFolder("jrx-s"),
                0,
                0,
                new LanShareProtocol.EventListener() {
                    @Override public void onPeersUpdated(List<JSONObject> peers) {}
                    @Override public void onConsentRequest(JSONObject request) {
                        javaRxSas.set(request.optString("sasCode"));
                        javaRxRef.get().respondToConsent(request.optString("transferId"), true);
                    }
                    @Override public void onSendAwaitingConsent(JSONObject info) {}
                    @Override public void onTransferProgress(JSONObject progress) {}
                    @Override public void onItemReceived(JSONObject itemRecord) {
                        javaReceived.add(itemRecord);
                    }
                    @Override public void onTransferComplete(JSONObject summary) {
                        rxDone.countDown();
                    }
                    @Override public void onTransferError(String direction, String message) {
                        rxDone.countDown();
                    }
                }
        );
        javaRxRef.set(javaReceiver);

        try {
            javaReceiver.startReceiveMode();
            int javaPort = javaReceiver.getBoundTcpPort();

            ProcessBuilder pb = new ProcessBuilder(
                    "node",
                    helper.getAbsolutePath(),
                    "send",
                    workDir.getAbsolutePath(),
                    String.valueOf(javaPort),
                    itemsManifest.getAbsolutePath()
            );
            Process nodeProc = pb.start();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(nodeProc.getInputStream(), StandardCharsets.UTF_8))) {
                String sentLine = br.readLine();
                assertTrue(nodeProc.waitFor(15, TimeUnit.SECONDS));
                assertEquals("Node sender failed", 0, nodeProc.exitValue());
                assertNotNull(sentLine);
                JSONObject sentEv = new JSONObject(sentLine);
                assertEquals("sent", sentEv.getString("event"));
                String nodeSas = sentEv.getJSONObject("summary").getString("sasCode");

                assertTrue(rxDone.await(10, TimeUnit.SECONDS));
                assertEquals("SAS must match identically between Windows Node & Android Java", nodeSas, javaRxSas.get());
                assertEquals(3, javaReceived.size());

                assertEquals(docHash, LanShareProtocol.sha256File(new File(javaReceived.get(0).getString("filePath"))));
                assertEquals(xlsxHash, LanShareProtocol.sha256File(new File(javaReceived.get(1).getString("filePath"))));
                assertEquals(photoHash, LanShareProtocol.sha256File(new File(javaReceived.get(2).getString("filePath"))));
                assertEquals(1797220888000L, javaReceived.get(2).getJSONObject("metadata").getLong("capturedAt"));
                assertEquals("Gửi từ Windows Desktop", javaReceived.get(2).getJSONObject("metadata").getString("caption"));
            } finally {
                nodeProc.destroyForcibly();
            }
        } finally {
            javaReceiver.shutdown();
        }
    }

    private LanShareProtocol.SendItem makeItem(String id, String cat, File f, String name, String mime, JSONObject meta) {
        LanShareProtocol.SendItem it = new LanShareProtocol.SendItem();
        it.itemId = id;
        it.category = cat;
        it.file = f;
        it.fileName = name;
        it.mimeType = mime;
        it.metadata = meta;
        return it;
    }
}
