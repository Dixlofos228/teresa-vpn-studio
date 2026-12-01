package studio.sdvig.mobile;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.database.Cursor;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Library {
    static final String ID = "[a-f0-9]{32}";
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    final File assets, exports;
    final Context context;

    Library(Context context) {
        this.context = context;
        this.assets = new File(context.getFilesDir(), "media");
        this.exports = new File(context.getFilesDir(), "exports");
        assets.mkdirs(); exports.mkdirs();
    }
    static String id() { return UUID.randomUUID().toString().replace("-",""); }
    static String requireId(String value) throws IOException {
        if (!value.matches(ID)) throw new IOException("Неизвестный идентификатор.");
        return value;
    }
    static void put(File file, JSONObject data) throws Exception {
        File temp = File.createTempFile(".pending-", ".json", file.getParentFile());
        try {
            try (FileOutputStream out = new FileOutputStream(temp)) { out.write(data.toString().getBytes(StandardCharsets.UTF_8)); }
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally { temp.delete(); }
    }
    static JSONObject get(File file) throws Exception {
        return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
    }
    static void discard(File privateScratch) {
        File[] entries = privateScratch.listFiles();
        if (entries != null) for (File entry : entries) discard(entry);
        privateScratch.delete();
    }
    JSONObject cachedVideo(String url, boolean allowMarked) {
        File[] folders = assets.listFiles();
        if (url.isEmpty() || folders == null) return null;
        Arrays.sort(folders, (a,b) -> Long.compare(b.lastModified(),a.lastModified()));
        for (File folder : folders) {
            if (!folder.getName().matches(ID) || !new File(folder,"asset").isFile()) continue;
            try {
                JSONObject asset = get(new File(folder,"meta.json"));
                JSONObject source = asset.optJSONObject("source");
                if (source != null && url.equals(source.optString("source_url"))
                    && "video".equals(asset.optString("kind"))
                    && (allowMarked || "clean_variant".equals(source.optString("watermark")))) return asset;
            } catch (Exception ignored) { /* An incomplete asset does not supply a cached video. */ }
        }
        return null;
    }
    JSONObject importUri(Uri uri) throws Exception {
        String name = null;
        try (Cursor cursor = context.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) name = cursor.getString(0);
        }
        if (name == null) name = uri.getLastPathSegment();
        if (name == null) throw new IOException("У файла нет имени.");
        try (InputStream is = context.getContentResolver().openInputStream(uri)) { return importStream(is, name, null); }
    }
    JSONObject importStream(InputStream input, String name, JSONObject source) throws Exception {
        String id = id();
        File pending = new File(assets, ".part-"+id);
        if (!pending.mkdir() || input == null) throw new IOException("Файл не открылся.");
        try {
            File out = new File(pending,"asset");
            try (FileOutputStream stream = new FileOutputStream(out)) { AndroidMedia.copy(input, stream); }
            JSONObject asset = AndroidMedia.describe(out, id, name);
            if (source != null) asset.put("source", source);
            put(new File(pending,"meta.json"), asset);
            Files.move(pending.toPath(), new File(assets,id).toPath(), StandardCopyOption.ATOMIC_MOVE);
            return asset;
        } finally { discard(pending); }
    }
    private JSONArray banners;
    private synchronized JSONObject libraryBanner(String field, String value) throws Exception {
        if (banners == null) {
            try (InputStream in=context.getAssets().open("media/banners/index.json"); ByteArrayOutputStream bytes=new ByteArrayOutputStream()) {
                AndroidMedia.copy(in,bytes);
                banners=new JSONArray(bytes.toString("UTF-8"));
            }
        }
        for (int i=0;i<banners.length();i++) {
            JSONObject entry=banners.getJSONObject(i);
            if (value.equals(entry.optString(field))) return entry;
        }
        throw new FileNotFoundException("Баннер отсутствует в библиотеке");
    }
    JSONObject asset(String id) throws Exception {
        File meta=new File(new File(assets,requireId(id)),"meta.json");
        return meta.isFile()?get(meta):libraryBanner("id",id);
    }
    // A seekable cache also works on devices where the APK compresses media assets.
    private synchronized File bannerFile(JSONObject data, boolean audio) throws Exception {
        String path=data.getString(audio?"audio_url":"url");
        long expected=data.getLong(audio?"audio_bytes":"bytes");
        File target=new File(context.getCacheDir(),"banner-"+requireId(data.getString("id"))+(audio?"-voice":"-video"));
        if (target.isFile() && target.length()==expected) return target;
        File temp=File.createTempFile("banner-",".part",context.getCacheDir());
        try {
            try (InputStream in=context.getAssets().open(path.substring(1));
                 FileOutputStream out=new FileOutputStream(temp)) { AndroidMedia.copy(in,out); }
            if (temp.length()!=expected) throw new IOException("Файл библиотеки баннеров повреждён.");
            Files.move(temp.toPath(),target.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
            return target;
        } finally { temp.delete(); }
    }
    private InputStream bannerStream(JSONObject data, boolean audio, long offset) throws Exception {
        // APK media entries are stored uncompressed, so their descriptors support real seeks.
        // Keep the cache as a fallback for a distributor that recompresses the assets.
        AssetFileDescriptor fd;
        try { fd=context.getAssets().openFd(data.getString(audio?"audio_url":"url").substring(1)); }
        catch (FileNotFoundException compressed) {
            FileInputStream raw=new FileInputStream(bannerFile(data,audio));
            try { raw.getChannel().position(offset); return raw; }
            catch (IOException e) { raw.close(); throw e; }
        }
        try {
            InputStream raw=fd.createInputStream();
            while (offset>0) {
                long n=raw.skip(offset);
                if(n<=0) throw new EOFException("Не удалось перейти к позиции в баннере.");
                offset-=n;
            }
            return raw; // The returned stream owns fd.
        } catch (IOException e) { fd.close(); throw e; }
    }
    File exportFile(String id, String name) throws IOException {
        if (!Arrays.asList("short.mp4","short.sdvig","preview.png").contains(name)) throw new IOException("Файл экспорта отсутствует.");
        return new File(new File(exports,requireId(id)),name);
    }
    JSONObject project(JSONObject body) throws Exception {
        JSONObject file = new JSONObject(body.toString());
        JSONObject ids = file.optJSONObject("media");
        JSONObject data = new JSONObject();
        for (String role : new String[]{"main","secondary","webcam","banner","audio"}) {
            if (ids != null && ids.has(role)) {
                Object obj = ids.get(role);
                String id = obj instanceof JSONObject ? ((JSONObject)obj).getString("id") : ids.getString(role);
                data.put(role, asset(id));
            }
        }
        if (!file.optBoolean("demo") && !data.has("main")) throw new IOException("Добавьте основной клип.");
        file.put("media", data);
        return file;
    }
    synchronized JSONObject startExport(JSONObject request) throws Exception {
        String id = id();
        File dir = new File(exports, id);
        if (!dir.mkdir()) throw new IOException("Не удалось создать файл экспорта.");
        try {
            JSONObject project = project(request);
            put(new File(dir,"short.sdvig"),project.put("schema",3));
            JSONObject s = project.getJSONObject("settings");
            int w = s.optInt("quality",1080);
            boolean projectOnly = request.optBoolean("project_only",false);
            JSONObject status = new JSONObject().put("id",id).put("state",projectOnly?"done":"queued").put("name",project.optString("name","Ролик"))
                .put("format",projectOnly?"project":"mp4").put("message",projectOnly?"Проект готов.":"В очереди").put("progress",projectOnly?100:0)
                .put("width",w).put("height",w*16/9).put("fps",s.optInt("fps",30)).put("duration",s.optDouble("duration",14))
                .put("preview",false).put("created",System.currentTimeMillis()/1000.);
            put(new File(dir,"status.json"),status); return status;
        } catch (Exception e) { discard(dir); throw e; }
    }
    synchronized JSONObject updateExport(String id, JSONObject change) throws Exception {
        if (!Arrays.asList("running","done","failed").contains(change.optString("state","running"))) throw new IOException("Некорректный статус.");
        File dir = new File(exports,requireId(id));
        JSONObject status = get(new File(dir,"status.json"));
        for (String field : new String[]{"state","message","progress","preview","duration","width","height","fps"}) {
            if (change.has(field)) status.put(field,change.get(field));
        }
        if (status.optString("state").equals("done")) {
            File part = new File(dir,"short.mp4.part");
            if (!part.isFile() || part.length() == 0) throw new IOException("Экспорт не создал видеоданные.");
            Files.move(part.toPath(),new File(dir,"short.mp4").toPath(),StandardCopyOption.ATOMIC_MOVE);
        } else if (status.optString("state").equals("failed")) new File(dir,"short.mp4.part").delete();
        put(new File(dir,"status.json"),status); return status;
    }
    synchronized JSONArray records(boolean recover) throws Exception {
        JSONArray result = new JSONArray();
        File[] dirs = exports.listFiles();
        if (dirs == null) return result;
        Arrays.sort(dirs,(a,b)->Long.compare(b.lastModified(),a.lastModified()));
        for (File dir : dirs) {
            if (!dir.getName().matches(ID) || !new File(dir,"status.json").isFile()) continue;
            JSONObject record = get(new File(dir,"status.json"));
            if (recover && Arrays.asList("queued","running").contains(record.optString("state"))) {
                record = updateExport(dir.getName(), new JSONObject().put("state","failed").put("message","Android закрыл предыдущую сессию. Запустите экспорт снова."));
            }
            result.put(record);
        }
        return result;
    }
    WebResourceResponse media(String path, String range, boolean head) throws Exception {
        String[] parts = path.split("/");
        File file=null;
        JSONObject packaged=null;
        boolean audio=false;
        String type;
        if (parts.length == 4 && parts[2].equals("upload")) {
            JSONObject data = asset(parts[3]);
            if (data.has("library_id")) packaged=data;
            else file=new File(new File(assets,parts[3]),"asset");
            type = AndroidMedia.mime(data.has("library_id")?data.getString("url"):data.getString("name"));
        } else if (parts.length == 4 && parts[2].equals("banners")) {
            audio=!path.endsWith(".mp4");
            packaged=libraryBanner(audio?"audio_url":"url",path);
            type=AndroidMedia.mime(path);
        } else if (parts.length == 5 && parts[2].equals("export")) {
            file = exportFile(parts[3],parts[4]); type = AndroidMedia.mime(file.getName());
        } else throw new IOException("Файл не найден.");
        long length = packaged!=null?packaged.getLong(audio?"audio_bytes":"bytes"):file.length(), first = 0, last = length-1;
        if (packaged==null && !file.isFile()) throw new IOException("Файл не найден.");
        Map<String,String> headers = new HashMap<>();
        headers.put("Accept-Ranges","bytes"); headers.put("Cache-Control","private, max-age=86400");
        headers.put("X-Content-Type-Options","nosniff");
        headers.put("Content-Security-Policy","sandbox; default-src 'none'; style-src 'unsafe-inline'");
        boolean partial = range != null;
        if (partial) {
            Matcher m = RANGE.matcher(range);
            try {
                if (!m.matches() || (m.group(1).isEmpty() && m.group(2).isEmpty())) throw new NumberFormatException();
                if (m.group(1).isEmpty()) first = Math.max(0,length-Long.parseLong(m.group(2)));
                else { first = Long.parseLong(m.group(1)); if (!m.group(2).isEmpty()) last = Math.min(last,Long.parseLong(m.group(2))); }
                if (last < first || first >= length) throw new NumberFormatException();
            } catch (NumberFormatException e) {
                headers.put("Content-Range","bytes */"+length);
                return new WebResourceResponse(type,null,416,"Range Not Satisfiable",headers,new ByteArrayInputStream(new byte[0]));
            }
            headers.put("Content-Range","bytes "+first+"-"+last+"/"+length);
        }
        long size = last-first+1;
        long initialOffset = first;
        headers.put("Content-Length", String.valueOf(size));
        InputStream body = new ByteArrayInputStream(new byte[0]);
        if (!head) {
            InputStream raw;
            if (packaged!=null) raw=bannerStream(packaged,audio,first);
            else {
                FileInputStream input=new FileInputStream(file);
                try { input.getChannel().position(first); }
                catch (IOException e) { input.close(); throw e; }
                raw=input;
            }
            body = new FilterInputStream(raw) {
                long remaining = size;
                // Chromium's intercepted URL loader seeks to the requested absolute offset
                // even after receiving status 206. The underlying channel is already there.
                // Some WebViews read without this initial skip. Both paths yield the same bytes.
                long virtualPrefix = initialOffset;
                @Override public long skip(long n) throws IOException {
                    if (n<=0) return 0;
                    long prefix = Math.min(n,virtualPrefix);
                    virtualPrefix-=prefix;
                    long real = super.skip(Math.min(n-prefix,remaining));
                    remaining-=real;
                    return prefix+real;
                }
                @Override public int available() { return (int)Math.min(Integer.MAX_VALUE,virtualPrefix+remaining); }
                @Override public int read(byte[] b,int off,int len) throws IOException {
                    virtualPrefix=0;
                    if (remaining<=0) return -1;
                    int n = super.read(b,off,(int)Math.min(len,remaining));
                    if (n>0) remaining-=n;
                    return n;
                }
                @Override public int read() throws IOException { virtualPrefix=0; if (remaining <= 0) return -1; int v=super.read(); if (v>=0) remaining--; return v; }
            };
        }
        return new WebResourceResponse(type,null,partial?206:200,partial?"Partial Content":"OK",headers,body);
    }
}
