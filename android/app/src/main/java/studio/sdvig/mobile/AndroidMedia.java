package studio.sdvig.mobile;

import android.graphics.BitmapFactory;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import android.webkit.MimeTypeMap;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Locale;
import java.util.List;
import java.util.Arrays;

public final class AndroidMedia {
    static final long LIMIT = 2L * 1024 * 1024 * 1024;
    private static final List<String> VIDEO = Arrays.asList("mp4","mov","m4v","webm","mkv");
    private static final List<String> AUDIO = Arrays.asList("mp3","wav","flac","ogg","m4a","aac");
    private static final List<String> IMAGES = Arrays.asList("png","jpg","jpeg","webp","gif","svg");

    static String mime(String name) {
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        switch (ext) {
            case "mjs": case "js": return "text/javascript";
            case "wasm": return "application/wasm";
            case "mp4": case "m4v": return "video/mp4";
            case "m4a": return "audio/mp4";
            case "mp3": return "audio/mpeg";
            case "ttf": return "font/ttf";
            case "svg": return "image/svg+xml";
            case "sdvig": return "application/json";
        }
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return mime == null ? "application/octet-stream" : mime;
    }

    static long copy(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[128 * 1024];
        long total = 0;
        int read;
        while ((read = input.read(buffer)) != -1) {
            total += read;
            if (total > LIMIT) throw new IOException("Допустимый размер файла — до 2 ГБ.");
            output.write(buffer, 0, read);
        }
        if (total == 0) throw new IOException("Файл пуст.");
        return total;
    }

    static JSONObject describe(File file, String id, String name) throws Exception {
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String kind = IMAGES.contains(ext) ? "image" : VIDEO.contains(ext) ? "video" : AUDIO.contains(ext) ? "audio" : "";
        if (kind.isEmpty()) throw new IOException("Формат файла не поддерживается.");
        int width = 0, height = 0;
        boolean hasAudio = false;
        double duration = 0;
        if ("image".equals(kind)) {
            if (ext.equals("svg")) {
                // WebView decodes SVG into an isolated image context. Never serve uploaded
                // documents as pages or frames. Apply a size bound before parsing the header.
                if (file.length() > 8 * 1024 * 1024) throw new IOException("SVG превышает 8 МБ.");
                javax.xml.parsers.DocumentBuilderFactory factory = javax.xml.parsers.DocumentBuilderFactory.newInstance();
                factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
                factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
                factory.setExpandEntityReferences(false);
                org.w3c.dom.Element root = factory.newDocumentBuilder().parse(file).getDocumentElement();
                if (!"svg".equals(root.getTagName())) throw new IOException("Некорректный SVG.");
                String[] box = root.getAttribute("viewBox").trim().split("[,\\s]+");
                width = box.length == 4 ? Math.round(Float.parseFloat(box[2])) : 300;
                height = box.length == 4 ? Math.round(Float.parseFloat(box[3])) : 150;
            } else {
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(file.getAbsolutePath(), options);
                width = options.outWidth; height = options.outHeight;
            }
        } else {
            MediaMetadataRetriever probe = new MediaMetadataRetriever();
            try {
                probe.setDataSource(file.getAbsolutePath());
                duration = value(probe, MediaMetadataRetriever.METADATA_KEY_DURATION) / 1000.;
                width = (int) value(probe, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
                height = (int) value(probe, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
                if (value(probe, MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) % 180 != 0) {
                    int w = width; width = height; height = w;
                }
                hasAudio = "yes".equalsIgnoreCase(probe.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO));
            } finally { probe.release(); }
            if (duration <= 0) throw new IOException("Android не определил длительность файла.");
        }
        if (!kind.equals("audio") && (width <= 0 || height <= 0)) throw new IOException("Android не смог открыть изображение или видео.");
        return new JSONObject().put("id", id).put("url", "/media/upload/"+id).put("name", name)
            .put("kind", kind).put("extension", "." + ext).put("bytes", file.length()).put("width", width)
            .put("height", height).put("has_video", !kind.equals("audio")).put("has_audio", hasAudio)
            .put("duration", duration).put("still", kind.equals("image"));
    }

    private static long value(MediaMetadataRetriever probe, int key) {
        String s = probe.extractMetadata(key);
        return s == null ? 0 : Long.parseLong(s);
    }

    private static final class Track {
        final MediaExtractor input;
        final int output;
        Track(MediaExtractor input, int output) { this.input = input; this.output = output; }
    }

    /** Interleave already-compressed samples. Preserve presentation times and rotation. */
    public static void mux(String video, String audio, String output) throws Exception {
        MediaMuxer muxer = new MediaMuxer(output, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        ArrayList<Track> tracks = new ArrayList<>();
        boolean started = false;
        try {
            for (String type : new String[]{"video/","audio/"}) {
                String path = type.equals("audio/") && !audio.isEmpty() ? audio : video;
                MediaExtractor input = new MediaExtractor();
                boolean retained = false;
                try {
                    input.setDataSource(path);
                    for (int i = 0; i < input.getTrackCount(); i++) {
                        MediaFormat format = input.getTrackFormat(i);
                        if (!format.getString(MediaFormat.KEY_MIME).startsWith(type)) continue;
                        if (type.equals("video/") && format.containsKey(MediaFormat.KEY_ROTATION)) {
                            muxer.setOrientationHint(format.getInteger(MediaFormat.KEY_ROTATION));
                        }
                        int target = muxer.addTrack(format);
                        input.selectTrack(i); tracks.add(new Track(input, target)); retained = true;
                        break;
                    }
                } finally { if (!retained) input.release(); }
                if (!retained && (type.equals("video/") || !audio.isEmpty())) throw new IOException("Площадка передала несовместимую дорожку.");
            }
            muxer.start(); started = true;
            ByteBuffer buffer = ByteBuffer.allocateDirect(512 * 1024);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            while (true) {
                Track next = null;
                long timestamp = Long.MAX_VALUE;
                for (Track track : tracks) {
                    long t = track.input.getSampleTime();
                    if (t >= 0 && t < timestamp) { next = track; timestamp = t; }
                }
                if (next == null) break;
                long bytes = next.input.getSampleSize();
                if (bytes > 48 * 1024 * 1024) throw new IOException("Кадр исходника слишком большой.");
                if (bytes > buffer.capacity()) buffer = ByteBuffer.allocateDirect((int) bytes);
                buffer.clear();
                int size = next.input.readSampleData(buffer, 0);
                if (size < 0) break;
                int flags = (next.input.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                info.set(0, size, timestamp, flags);
                muxer.writeSampleData(next.output, buffer, info);
                next.input.advance();
            }
            muxer.stop(); started = false;
        } finally {
            for (Track t : tracks) t.input.release();
            if (started) { try { muxer.stop(); } catch (RuntimeException ignored) {} }
            muxer.release();
        }
    }
    private AndroidMedia() {}
}
