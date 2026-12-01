package studio.sdvig.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;

public final class ShareProvider extends ContentProvider {
    @Override public boolean onCreate() { return true; }
    private File lookup(Uri uri) throws FileNotFoundException {
        List<String> parts=uri.getPathSegments();
        if(parts.size()!=2 || !parts.get(0).matches(Library.ID) || !parts.get(1).equals("short.mp4")) throw new FileNotFoundException();
        File f=new File(new File(new File(getContext().getFilesDir(),"exports"),parts.get(0)),"short.mp4");
        if(!f.isFile()) throw new FileNotFoundException();
        return f;
    }
    @Override public String getType(Uri uri) { return "video/mp4"; }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        if(!"r".equals(mode)) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(lookup(uri),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String sort) {
        try {
            File f=lookup(uri); String[] cols=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;
            MatrixCursor out=new MatrixCursor(cols);MatrixCursor.RowBuilder row=out.newRow();
            for(String col:cols) row.add(col.equals(OpenableColumns.DISPLAY_NAME)?"Teresa-VPN-Studio.mp4":col.equals(OpenableColumns.SIZE)?f.length():null);
            return out;
        }catch(FileNotFoundException e){return null;}
    }
    @Override public Uri insert(Uri uri,ContentValues values){throw new UnsupportedOperationException();}
    @Override public int delete(Uri uri,String selection,String[] args){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues values,String selection,String[] args){throw new UnsupportedOperationException();}
}
