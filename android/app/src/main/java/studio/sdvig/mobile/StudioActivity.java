package studio.sdvig.mobile;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class StudioActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net", START = "https://" + HOST + "/index.html";
    private static final int PICK_MEDIA=41, SAVE_FILE=42, PICK_HTML=43;
    private final ExecutorService io = Executors.newFixedThreadPool(3);
    private Library library;
    private WebView web;
    private String pickToken, saveToken;
    private File saveFile;
    private ValueCallback<Uri[]> htmlPick;
    private final Map<String, File> tempInputs = Collections.synchronizedMap(new HashMap<>());

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        library = new Library(this);
        try { library.records(true); } catch (Exception e) { Log.e("Sdvig","Opening export history",e); }
        android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
        frame.setBackgroundColor(0xff000000);
        web = new WebView(this);
        web.setBackgroundColor(0xff000000);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false); settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (htmlPick != null) htmlPick.onReceiveValue(null);
                htmlPick = callback;
                // SAF providers often classify .sdvig, .srt and .vtt as generic binary.
                // Their dedicated editor importers validate the selected document.
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try { startActivityForResult(picker,PICK_HTML); } catch (Exception e) { htmlPick = null; callback.onReceiveValue(null); }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (uri.toString().equals(START)) return false;
                String host = uri.getHost();
                boolean allowedHost = host != null && java.util.Set.of("www.youtube.com", "youtube.com", "youtu.be",
                        "www.tiktok.com", "vt.tiktok.com", "vm.tiktok.com", "www.instagram.com", "bbounce.app", "www.pexels.com").contains(host);
                boolean telegramBot = "https://t.me/TeresaVPN_bot".equals(uri.toString());
                if (req.isForMainFrame() && req.hasGesture() && "https".equals(uri.getScheme()) && (allowedHost || telegramBot)) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (android.content.ActivityNotFoundException ex) {
                        android.widget.Toast.makeText(StudioActivity.this, "Установите браузер для просмотра ссылки.", android.widget.Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl(); String path = uri.getPath();
                try {
                    if (!"https".equals(uri.getScheme()) || !HOST.equals(uri.getHost()) || path == null ||
                        path.contains("..") || path.contains("\\") || (!"GET".equals(req.getMethod()) && !"HEAD".equals(req.getMethod()))) return missing();
                    if (req.isForMainFrame() && !path.equals("/index.html")) return missing();
                    if (path.startsWith("/media/upload/") || path.startsWith("/media/export/") || (path.startsWith("/media/banners/") && (path.endsWith(".mp4") || path.endsWith(".mp3") || path.endsWith(".m4a") || path.endsWith(".wav") || path.endsWith(".ogg")))) {
                        String range = null;
                        for (Map.Entry<String,String> header : req.getRequestHeaders().entrySet())
                            if (header.getKey().equalsIgnoreCase("range")) range = header.getValue();
                        return library.media(path,range,"HEAD".equals(req.getMethod()));
                    }
                    InputStream stream = getAssets().open(path.substring(1));
                    String mime = AndroidMedia.mime(path);
                    Map<String,String> headers = new HashMap<>();
                    headers.put("X-Content-Type-Options","nosniff");
                    headers.put("Cache-Control","no-cache");
                    if (path.equals("/index.html")) {
                        String html;
                        try (InputStream is = stream; ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                            AndroidMedia.copy(is,bytes); html = bytes.toString("UTF-8");
                        }
                        html = html.replace("<head>","<head><script src='/android-bridge.js'></script>");
                        stream = new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8));
                        headers.put("Content-Security-Policy","default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'");
                    }
                    return new WebResourceResponse(mime,mime.startsWith("text/")?"utf-8":null,200,"OK",headers,stream);
                } catch (Exception e) { return missing(); }
            }
        });
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web.addJavascriptInterface(new Bridge(),"SdvigNative");
        frame.addView(web, new android.widget.FrameLayout.LayoutParams(-1,-1));
        setContentView(frame); web.loadUrl(START);
    }
    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain","utf-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    private void reply(String token, Object result, Throwable error) {
        String msg = error == null ? "" : error.getMessage();
        if (error != null) {
            if (msg == null || msg.trim().isEmpty()) msg = "Операция не завершилась.";
            msg = msg.replaceFirst("^\\w+(Exception|Error): ","");
            if (msg.length() > 360) msg = msg.substring(0,360);
        }
        String js = "window.__sdvigReply(" + JSONObject.quote(token) + "," +
            (error == null ? JSONObject.NULL:JSONObject.quote(msg)) + "," +
            (result == null ? JSONObject.NULL: result instanceof String ? JSONObject.quote((String)result) : result.toString()) + ")";
        runOnUiThread(()->{ if (web != null) web.evaluateJavascript(js,null); });
    }
    final class Bridge {
        @JavascriptInterface public void call(String token, String operation, String params) {
            if (token==null || !token.matches("[a-zA-Z0-9_-]{1,64}") || params==null || params.length()>3*1024*1024) return;
            io.execute(()->{
                try {
                    JSONObject data = new JSONObject(params);
                    switch (operation) {
                        case "clipboard": runOnUiThread(()-> {
                            try {
                                ClipboardManager cm=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
                                ClipData clip=cm.getPrimaryClip();
                                CharSequence text=clip==null||clip.getItemCount()==0?null:clip.getItemAt(0).getText();
                                reply(token,text==null?"":text.toString(),null);
                            } catch (Exception e) { reply(token,null,e); }
                        }); return;
                        case "pick": runOnUiThread(()->pick(token,data.optString("role"))); return;
                        case "save": {
                            File file = library.exportFile(data.getString("id"),data.getString("name"));
                            if (!file.isFile()) throw new IOException("Файл экспорта пока недоступен.");
                            runOnUiThread(()->save(token,file)); return;
                        }
                        case "share": {
                            String id=Library.requireId(data.getString("id"));
                            File file=library.exportFile(id,"short.mp4");
                            if (!file.isFile()) throw new IOException("Экспорт MP4 ещё не готов.");
                            runOnUiThread(()->{
                                try {
                                    Uri uri = new Uri.Builder().scheme("content").authority(getPackageName()+".share").appendPath(id).appendPath("short.mp4").build();
                                    Intent send = new Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM,uri)
                                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                    send.setClipData(ClipData.newRawUri("Teresa VPN Studio",uri));
                                    startActivity(Intent.createChooser(send,"Поделиться роликом")); reply(token,true,null);
                                } catch (Exception e) { reply(token,null,e); }
                            }); return;
                        }
                        case "import-url": {
                            if (data.optBoolean("reuse") && "secondary".equals(data.optString("role"))) {
                                JSONObject cached=library.cachedVideo(data.getString("url"),data.optBoolean("allow_marked"));
                                if (cached != null) { reply(token,cached.put("cache_hit",true),null); return; }
                            }
                            File scratch=Files.createTempDirectory(getCacheDir().toPath(),"source-").toFile();
                            try {
                                synchronized(Python.class) { if(!Python.isStarted()) Python.start(new AndroidPlatform(getApplicationContext())); }
                                String result=Python.getInstance().getModule("mobile_import").callAttr("acquire",data.getString("url"),
                                    data.optString("role","main"),data.optBoolean("allow_marked"),scratch.getPath()).toString();
                                JSONObject found=new JSONObject(result);
                                try(FileInputStream is=new FileInputStream(found.getString("file"))) {
                                    reply(token,library.importStream(is,found.getString("name"),found.getJSONObject("source")),null);
                                }
                            } finally { Library.discard(scratch); }
                            return;
                        }
                        case "begin-input": {
                            String id=Library.id(); File file=File.createTempFile("picked-",".part",getCacheDir());
                            tempInputs.put(id,file); reply(token,id,null); return;
                        }
                        case "write-input": case "write-export": {
                            File file;
                            if(operation.equals("write-input")) file=tempInputs.get(data.getString("id"));
                            else {
                                String id=Library.requireId(data.getString("id"));
                                String name=data.getString("name");
                                if(!name.equals("short.mp4") && !name.equals("preview.png")) throw new IOException("Неизвестный файл.");
                                File finalFile=library.exportFile(id,name);
                                file=name.equals("short.mp4") ? new File(finalFile.getParentFile(),"short.mp4.part"):finalFile;
                            }
                            if(file==null) throw new IOException("Файл не найден.");
                            long pos=data.getLong("position"); byte[] bytes=Base64.decode(data.getString("bytes"),Base64.DEFAULT);
                            if(bytes.length>768*1024 || pos<0 || pos+bytes.length>AndroidMedia.LIMIT) throw new IOException("Достигнут лимит размера 2 ГБ.");
                            try(RandomAccessFile output=new RandomAccessFile(file,"rw")) { output.seek(pos); output.write(bytes); }
                            reply(token,true,null); return;
                        }
                        case "finish-input": case "abort-input": {
                            File file=tempInputs.remove(data.getString("id")); if(file==null) throw new IOException("Файл не найден.");
                            try {
                                if(operation.equals("abort-input")) reply(token,true,null);
                                else try(InputStream input=new FileInputStream(file)) { reply(token,library.importStream(input,data.getString("name"),null),null); }
                            } finally { file.delete(); }
                            return;
                        }
                        case "export-start": reply(token,library.startExport(data),null); return;
                        case "export-state": reply(token,Library.get(new File(new File(library.exports,Library.requireId(data.getString("id"))),"status.json")),null); return;
                        case "export-update": reply(token,library.updateExport(data.getString("id"),data),null); return;
                        case "export-project": reply(token,Library.get(library.exportFile(data.getString("id"),"short.sdvig")),null); return;
                        case "export-list": reply(token,library.records(false),null); return;
                        case "wake": runOnUiThread(()->{web.setKeepScreenOn(data.optBoolean("active"));reply(token,true,null);}); return;
                        default: throw new IOException("Операция недоступна.");
                    }
                } catch (Exception e) { reply(token,null,e); }
            });
        }
    }
    private void pick(String token,String role) {
        if(pickToken!=null) {reply(token,null,new IOException("Выбор файла уже открыт."));return;}
        pickToken=token;
        String[] types=role.equals("audio")?new String[]{"audio/*"}:role.equals("webcam")?new String[]{"video/*"}:new String[]{"video/*","image/*"};
        Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(types.length==1?types[0]:"*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES,types).putExtra(Intent.EXTRA_ALLOW_MULTIPLE,role.equals("main"));
        try { startActivityForResult(pick,PICK_MEDIA); } catch (Exception e) { pickToken=null;reply(token,null,e); }
    }
    private void save(String token,File file) {
        if(saveToken!=null) {reply(token,null,new IOException("Диалог сохранения уже открыт."));return;}
        saveToken=token;saveFile=file;
        Intent pick=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(AndroidMedia.mime(file.getName()))
            .putExtra(Intent.EXTRA_TITLE,"Teresa-Studio-"+file.getParentFile().getName().substring(0,6)+file.getName().substring(file.getName().lastIndexOf('.')));
        try {startActivityForResult(pick,SAVE_FILE);} catch (Exception e) {saveToken=null;reply(token,null,e);}
    }
    @Override protected void onActivityResult(int code,int result,Intent data) {
        super.onActivityResult(code,result,data);
        if(code==PICK_HTML && htmlPick!=null) {htmlPick.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));htmlPick=null;return;}
        if(code==PICK_MEDIA && pickToken!=null) {
            String token=pickToken;pickToken=null;
            io.execute(()->{ try {
                JSONArray list=new JSONArray();
                if(result==RESULT_OK && data!=null) {
                    if(data.getClipData()!=null) for(int i=0;i<data.getClipData().getItemCount();i++)
                        list.put(library.importUri(data.getClipData().getItemAt(i).getUri()));
                    else if(data.getData()!=null) list.put(library.importUri(data.getData()));
                }
                reply(token,list,null);
            } catch(Exception e){reply(token,null,e);} });
        }
        if(code==SAVE_FILE && saveToken!=null) {
            String token=saveToken;File source=saveFile;saveToken=null;saveFile=null;
            if(result!=RESULT_OK || data==null || data.getData()==null) {reply(token,false,null);return;}
            io.execute(()->{try(InputStream input=new FileInputStream(source);OutputStream output=getContentResolver().openOutputStream(data.getData(),"wt")){
                if(output==null) throw new IOException("Папка недоступна для записи.");AndroidMedia.copy(input,output);reply(token,true,null);
            }catch(Exception e){reply(token,null,e);}});
        }
    }
    @Override public void onBackPressed() {
        web.evaluateJavascript("(function(){var d=document.querySelector('dialog[open]');if(d){d.close();return true;}var p=document.getElementById('secondary-page');if(p&&!p.hidden){document.querySelector('[data-action=studio]').click();return true;}return false;})()",v->{if("false".equals(v)) moveTaskToBack(true);});
    }
    @Override protected void onDestroy() {
        io.shutdown();if(web!=null){web.removeJavascriptInterface("SdvigNative");web.destroy();web=null;}super.onDestroy();
    }
}
