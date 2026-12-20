package com.example.wearbridge.health

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

/** Local journal for incremental, resumable transfer of real sensor measurements. */
internal object HistoryStore {
    private const val PAGE_SIZE = 6
    private const val CAPACITY = 2048
    private const val RETENTION_MS = 7 * 24 * 60 * 60 * 1000L
    private var database: Database? = null

    @Synchronized
    private fun db(context: Context): SQLiteDatabase {
        val helper = database ?: Database(context.applicationContext).also { database = it }
        return helper.writableDatabase
    }

    fun bootInstant(): Instant =
        Instant.ofEpochMilli(System.currentTimeMillis() - SystemClock.elapsedRealtime())

    fun recordHeartRate(context: Context, at: Long, value: Double) {
        if (at <= 0 || value !in 20.0..300.0 || !TelemetryStore.hasHeartRatePermission(context)) return
        val database = db(context)
        val minute = at / 60_000
        // The MeasureClient can report several readings within a single second.
        database.insertWithOnConflict("samples", null, values("hr", at, at, value).apply {
            put("bucket", minute)
        }, SQLiteDatabase.CONFLICT_IGNORE)
        prune(database, at)
    }

    fun recordSteps(context: Context, start: Long, end: Long, total: Long) {
        if (start <= 0 || end <= start || total !in 0..1_000_000) return
        val day = Instant.ofEpochMilli(end - 1).atZone(ZoneId.systemDefault()).toLocalDate().toString()
        val database = db(context)
        database.beginTransaction()
        try {
            val previous = database.rawQuery("SELECT end_at, total FROM step_totals WHERE day = ?", arrayOf(day)).use {
                if (it.moveToFirst()) it.getLong(0) to it.getLong(1) else null
            }
            if (previous == null || end > previous.first) {
                val delta = total - (previous?.second ?: 0)
                val intervalStart = maxOf(start, previous?.first ?: start)
                if (delta > 0 && end > intervalStart) {
                    database.insertOrThrow("samples", null, values("steps", intervalStart, end, delta.toDouble()))
                }
                database.insertWithOnConflict("step_totals", null, ContentValues().apply {
                    put("day", day)
                    put("end_at", end)
                    put("total", total)
                }, SQLiteDatabase.CONFLICT_REPLACE)
                database.delete("step_totals", "end_at < ?", arrayOf((end - RETENTION_MS).toString()))
                prune(database, end)
            }
            database.setTransactionSuccessful()
        } finally {
            database.endTransaction()
        }
    }

    fun page(context: Context, after: Long, heartRateAllowed: Boolean, stepsAllowed: Boolean): ByteArray {
        val samples = JSONArray()
        db(context).rawQuery(
            "SELECT id, kind, start_at, end_at, value FROM samples " +
                "WHERE id > ? AND end_at >= ? AND ((kind = 'hr' AND ? = '1') OR (kind = 'steps' AND ? = '1')) " +
                "ORDER BY id LIMIT $PAGE_SIZE",
            arrayOf(after.toString(), (System.currentTimeMillis() - RETENTION_MS).toString(),
                if (heartRateAllowed) "1" else "0", if (stepsAllowed) "1" else "0"),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                samples.put(JSONArray()
                    .put(cursor.getLong(0)).put(cursor.getString(1)).put(cursor.getLong(2))
                    .put(cursor.getLong(3)).put(cursor.getDouble(4)))
            }
        }
        return JSONObject().put("v", 1).put("records", samples).toString().encodeToByteArray()
    }

    private fun values(kind: String, start: Long, end: Long, value: Double) = ContentValues().apply {
        put("kind", kind)
        put("start_at", start)
        put("end_at", end)
        put("value", value)
    }

    private fun prune(database: SQLiteDatabase, now: Long) {
        database.delete("samples", "end_at < ?", arrayOf((now - RETENTION_MS).toString()))
        database.execSQL(
            "DELETE FROM samples WHERE id <= (SELECT id FROM samples ORDER BY id DESC LIMIT 1 OFFSET $CAPACITY)",
        )
    }

    private class Database(context: Context) : SQLiteOpenHelper(context, "wearbridge-history.db", null, 1) {
        override fun onCreate(database: SQLiteDatabase) {
            database.execSQL(
                "CREATE TABLE samples (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, " +
                    "start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, value REAL NOT NULL, bucket INTEGER UNIQUE)",
            )
            database.execSQL("CREATE TABLE step_totals (day TEXT PRIMARY KEY, end_at INTEGER NOT NULL, total INTEGER NOT NULL)")
        }

        override fun onUpgrade(database: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
    }
}
