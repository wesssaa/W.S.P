package nl.cijferpacks.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/* Geeft het plaatje van "Overzicht als plaatje" (cache/share/…) alleen-lezen door aan de app waarmee je deelt
   (WhatsApp enzovoort). Niet geëxporteerd: een andere app kan er alleen bij met de tijdelijke leesrechten van het deel-scherm.
   Alleen gewone bestandsnamen uit die ene map, geen paden */
public class ImageProvider extends ContentProvider {
    static final String AUTH = "nl.cijferpacks.app.images";

    static File dir(android.content.Context c) { return new File(c.getCacheDir(), "share"); }

    /* plaatjes ouder dan maxAge weg (alles met 0) */
    static void cleanup(android.content.Context c, long maxAge) {
        File[] fs = dir(c).listFiles();
        if (fs == null) return;
        long now = System.currentTimeMillis();
        for (File f : fs) if (now - f.lastModified() > maxAge) f.delete();
    }

    private File file(Uri uri) throws FileNotFoundException {
        String n = uri.getLastPathSegment();
        if (n == null || !n.matches("[A-Za-z0-9._-]+\\.png") || getContext() == null) throw new FileNotFoundException();
        File f = new File(dir(getContext()), n);
        if (!f.isFile()) throw new FileNotFoundException();
        return f;
    }

    @Override public boolean onCreate() { return true; }

    @Override public String getType(Uri uri) { return "image/png"; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] proj, String sel, String[] args, String sort) {
        try {
            File f = file(uri);
            MatrixCursor c = new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
            c.addRow(new Object[] { f.getName(), f.length() });
            return c;
        } catch (FileNotFoundException e) { return null; }
    }

    @Override public Uri insert(Uri uri, ContentValues v) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
