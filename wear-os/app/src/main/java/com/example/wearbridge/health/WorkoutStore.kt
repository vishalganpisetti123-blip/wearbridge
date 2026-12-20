package com.example.wearbridge.health

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Only for recovery of completed sessions from older builds. */
internal object WorkoutStore {
    private const val PAGE_SIZE = 4

    private fun preferences(context: Context) =
        context.getSharedPreferences("wearbridge_workouts", Context.MODE_PRIVATE)

    @Synchronized
    fun page(context: Context, after: Long): ByteArray {
        val records = JSONArray(preferences(context).getString("records", "[]"))
        val page = JSONArray()
        for (index in 0 until records.length()) {
            val record = records.getJSONArray(index)
            if (record.getLong(0) > after) page.put(record)
            if (page.length() == PAGE_SIZE) break
        }
        return JSONObject().put("v", 1).put("records", page).toString().encodeToByteArray()
    }
}
